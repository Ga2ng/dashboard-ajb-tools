const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const http = require('http');
const fs = require('fs');
const { URL } = require('url');
const {
  connectBrowser,
  disconnectBrowser,
  getBrowserStatus,
  getActivePage,
  launchChrome,
  navigateToReportPage,
  navigateToStockOpnamePage
} = require('./browser/connect');
const { inspectCurrentPage, scrapeGoodsReceipts } = require('./scraper/gr-scraper');
const {
  scanBranchesOnStockOpnamePage,
  runStockOpnameBatchScraper
} = require('./scraper/so-scraper');
const { getEndpointConfig, pingEndpoint } = require('./services/sheets');
const {
  KNOWN_16_OUTLETS,
  parsePurchaseFlowExcel,
  findLatestLocalPurchaseFlowExcel
} = require('./services/excel-parser');
const { listSavedSoRuns } = require('./services/so-merger');
const { syncParsedExcelToSheets, appendFileLog } = require('./services/sync');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const DASHBOARD_DIR = path.resolve(__dirname, '../dashboard');
const SO_EXPORTS_DIR = path.resolve(__dirname, '../data/so-exports');

// State Mode 1: Purchase Flow (PO -> GR -> PI -> PP)
const runtimeState = {
  isRunning: false,
  stopRequested: false,
  stage: 'idle',
  percent: 0,
  message: 'Siap dijalankan',
  lastFile: null,
  lastResult: null,
  lastSync: {
    endpointConfigured: getEndpointConfig().configured,
    connected: null,
    status: 'Belum diuji',
    sentCount: 0,
    error: null
  },
  logs: []
};

// State Mode 2: Stock Opname (Terpisah penuh dari Purchase Flow)
const soRuntimeState = {
  isRunning: false,
  stopRequested: false,
  stage: 'idle',
  percent: 0,
  totalFound: 0,
  processedCount: 0,
  currentOpnameId: '',
  message: 'Siap menjalankan Stock Opname scraper',
  branches: [...KNOWN_16_OUTLETS],
  lastManifest: null,
  error: null
};

function addLog(level, message, meta = null) {
  const item = {
    time: new Date().toISOString(),
    level,
    message,
    meta
  };
  runtimeState.logs.unshift(item);
  if (runtimeState.logs.length > 150) {
    runtimeState.logs.length = 150;
  }
  appendFileLog(item);
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 10 * 1024 * 1024) {
        reject(new Error('Payload terlalu besar'));
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (_) {
        reject(new Error('Format JSON request tidak valid'));
      }
    });
    req.on('error', reject);
  });
}

function serveStaticFile(reqPath, res) {
  const cleanPath = reqPath === '/' ? '/index.html' : reqPath.split('?')[0];
  const resolved = path.resolve(DASHBOARD_DIR, '.' + cleanPath);

  if (!resolved.startsWith(DASHBOARD_DIR) || !fs.existsSync(resolved)) {
    sendJson(res, 404, { ok: false, error: 'Not Found' });
    return;
  }

  const ext = path.extname(resolved).toLowerCase();
  const mimeTypes = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8'
  };

  res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'text/plain; charset=utf-8' });
  fs.createReadStream(resolved).pipe(res);
}

function serveDownloadFile(res, filePath, downloadName, contentType) {
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(SO_EXPORTS_DIR) || !fs.existsSync(resolved)) {
    return sendJson(res, 404, { ok: false, error: 'File hasil export tidak ditemukan.' });
  }
  const stat = fs.statSync(resolved);
  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': stat.size,
    'Content-Disposition': `attachment; filename="${downloadName}"`,
    'Cache-Control': 'no-store'
  });
  fs.createReadStream(resolved).pipe(res);
}

async function handleApi(req, res) {
  const parsedUrl = new URL(req.url, `http://${HOST}:${PORT}`);
  const urlPath = parsedUrl.pathname;

  try {
    if (req.method === 'GET' && urlPath === '/api/state') {
      const browser = await getBrowserStatus();
      const endpoint = getEndpointConfig();
      const latestLocalExcel = findLatestLocalPurchaseFlowExcel();
      const savedSoRuns = listSavedSoRuns(SO_EXPORTS_DIR);
      runtimeState.lastSync.endpointConfigured = endpoint.configured;

      return sendJson(res, 200, {
        ok: true,
        browser,
        endpoint: {
          configured: endpoint.configured,
          urlPreview: endpoint.url ? endpoint.url.slice(0, 52) + '...' : '(belum diisi di .env)'
        },
        latestLocalExcel: latestLocalExcel
          ? { name: latestLocalExcel.name, sizeBytes: latestLocalExcel.sizeBytes }
          : null,
        runtime: runtimeState,
        soRuntime: soRuntimeState,
        soSavedRuns: savedSoRuns
      });
    }

    // ==================== BROWSER CDP ROUTES (SHARED) ====================
    if (req.method === 'POST' && urlPath === '/api/browser/launch') {
      const body = await readJsonBody(req).catch(() => ({}));
      const mode = body.mode === 'so' ? 'so' : 'po';
      const info = launchChrome(mode);
      addLog(
        'info',
        `Chrome CDP dibuka menuju ${info.targetUrl}. Silakan login ESB secara manual.`
      );
      return sendJson(res, 200, { ok: true, ...info });
    }

    if (req.method === 'POST' && urlPath === '/api/browser/connect') {
      const status = await connectBrowser();
      addLog(
        'success',
        `Terhubung ke Chrome CDP (${status.tabCount} tab). URL aktif: ${status.activeTab?.url || '-'}`
      );
      return sendJson(res, 200, { ok: true, browser: status });
    }

    if (req.method === 'POST' && urlPath === '/api/browser/goto-report') {
      const session = await navigateToReportPage();
      addLog(
        session.sessionReady ? 'success' : 'warn',
        `Navigasi Purchase Report: ${session.reason}`
      );
      return sendJson(res, 200, { ok: true, session });
    }

    if (req.method === 'POST' && urlPath === '/api/browser/disconnect') {
      await disconnectBrowser();
      addLog('info', 'Koneksi CDP diputus dari dashboard.');
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && urlPath === '/api/browser/inspect') {
      const page = getActivePage('po');
      const inspection = await inspectCurrentPage(page);
      addLog(
        'info',
        `Inspeksi halaman PO: inputPeriod=${inspection.details.periodInputFound}, queue=${inspection.queuePreview.latestFiles.length} file.`
      );
      return sendJson(res, 200, { ok: true, inspection });
    }

    // ==================== MODE 1: PURCHASE FLOW ROUTES ====================
    if (req.method === 'POST' && urlPath === '/api/sheets/ping') {
      addLog('info', 'Menguji koneksi ke endpoint Google Apps Script...');
      const pong = await pingEndpoint();
      runtimeState.lastSync.connected = true;
      runtimeState.lastSync.status = `Terhubung (${pong.spreadsheet_name || 'Spreadsheet OK'})`;
      runtimeState.lastSync.error = null;
      addLog('success', `Koneksi Apps Script berhasil: ${pong.spreadsheet_name || 'OK'}`);
      return sendJson(res, 200, { ok: true, pong });
    }

    if (req.method === 'POST' && urlPath === '/api/sheets/import-latest-excel') {
      if (runtimeState.isRunning) {
        return sendJson(res, 409, { ok: false, error: 'Proses Purchase Flow sedang berjalan.' });
      }

      const latestFile = findLatestLocalPurchaseFlowExcel();
      if (!latestFile) {
        return sendJson(res, 404, {
          ok: false,
          error:
            'Tidak ditemukan file "Purchase Flow Report_*.xlsx" di folder Downloads maupun data/downloads.'
        });
      }

      runtimeState.isRunning = true;
      runtimeState.stage = 'converting';
      runtimeState.percent = 25;
      runtimeState.message = `Membaca & mengonversi ${latestFile.name}...`;
      addLog('info', `[PO] Mengonversi file lokal: ${latestFile.name}`);

      try {
        const parsedExcel = parsePurchaseFlowExcel(latestFile.fullPath, latestFile.name);
        const summary = await syncParsedExcelToSheets({
          parsedExcel,
          periodStart: parsedExcel.metadata.periodStart,
          periodEnd: parsedExcel.metadata.periodEnd,
          onProgress: (p) => {
            runtimeState.stage = p.stage;
            runtimeState.percent = p.percent || 92;
            runtimeState.message = p.message;
          }
        });

        runtimeState.lastFile = latestFile.name;
        runtimeState.lastResult = summary;
        runtimeState.lastSync = {
          endpointConfigured: true,
          connected: true,
          status: `Sync Berhasil (${latestFile.name})`,
          sentCount: summary.sent_records,
          error: null
        };
        runtimeState.percent = 100;
        runtimeState.stage = 'idle';
        runtimeState.message = `Selesai! ${summary.sent_records} PO dikirim.`;
        addLog(
          'success',
          `[PO] Import Excel ke Spreadsheet selesai (${summary.sync_id}): Total=${summary.total_found}, Baru=${summary.new_records}, Update=${summary.updated_records}`
        );

        return sendJson(res, 200, { ok: true, summary });
      } catch (err) {
        runtimeState.stage = 'error';
        runtimeState.percent = 0;
        runtimeState.message = `Gagal: ${err.message}`;
        runtimeState.lastSync.error = err.message;
        throw err;
      } finally {
        runtimeState.isRunning = false;
      }
    }

    if (req.method === 'POST' && urlPath === '/api/scrape/stop') {
      if (runtimeState.isRunning) {
        runtimeState.stopRequested = true;
        runtimeState.message = 'Menghentikan proses Purchase Flow...';
        addLog('warn', '[PO] Permintaan Stop diterima.');
      }
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && urlPath === '/api/scrape/start') {
      if (runtimeState.isRunning || soRuntimeState.isRunning) {
        return sendJson(res, 409, {
          ok: false,
          error: 'Ada proses automation lain yang sedang berjalan di Chrome.'
        });
      }

      const body = await readJsonBody(req);
      const { periodStart, periodEnd, syncToSheets = true } = body;

      if (!periodStart || !periodEnd) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Tanggal awal dan tanggal akhir wajib diisi.'
        });
      }
      if (periodStart > periodEnd) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Tanggal awal tidak boleh melebihi tanggal akhir.'
        });
      }

      const page = getActivePage('po');

      runtimeState.isRunning = true;
      runtimeState.stopRequested = false;
      runtimeState.stage = 'starting';
      runtimeState.percent = 5;
      runtimeState.message = 'Memulai automation Report PO Payment ESB...';
      addLog('info', `[PO] Memulai penarikan report periode ${periodStart} s/d ${periodEnd}`);

      (async () => {
        try {
          const parsedExcel = await scrapeGoodsReceipts(page, {
            periodStart,
            periodEnd,
            shouldStop: () => runtimeState.stopRequested,
            onProgress: (p) => {
              if (p.stage) runtimeState.stage = p.stage;
              if (typeof p.percent === 'number') runtimeState.percent = p.percent;
              if (p.message) runtimeState.message = p.message;
            }
          });

          runtimeState.lastFile = parsedExcel.fileName;
          addLog(
            'success',
            `[PO] Excel terunduh & dikonversi (${parsedExcel.fileName}): ${parsedExcel.stats.uniquePoCount} PO.`
          );

          if (syncToSheets && getEndpointConfig().configured) {
            const summary = await syncParsedExcelToSheets({
              parsedExcel,
              periodStart,
              periodEnd,
              onProgress: (p) => {
                runtimeState.stage = p.stage;
                if (typeof p.percent === 'number') runtimeState.percent = p.percent;
                runtimeState.message = p.message;
              }
            });

            runtimeState.lastResult = summary;
            runtimeState.lastSync = {
              endpointConfigured: true,
              connected: true,
              status: 'Sinkronisasi Berhasil',
              sentCount: summary.sent_records,
              error: null
            };
            runtimeState.percent = 100;
            runtimeState.message = `Selesai! ${summary.sent_records} PO disinkronkan.`;
            addLog(
              'success',
              `[PO] Sync Spreadsheet selesai (${summary.sync_id}): Baru=${summary.new_records}, Update=${summary.updated_records}`
            );
          } else {
            runtimeState.lastResult = {
              total_found: parsedExcel.stats.uniquePoCount,
              sudah_gr_count: parsedExcel.stats.sudahGrCount,
              sudah_pi_count: parsedExcel.stats.sudahPiCount,
              sudah_pp_count: parsedExcel.stats.sudahPpCount,
              new_records: 0,
              updated_records: 0
            };
            runtimeState.percent = 100;
            runtimeState.message = `Excel berhasil dikonversi (${parsedExcel.stats.uniquePoCount} PO).`;
          }
        } catch (err) {
          runtimeState.stage = 'error';
          runtimeState.percent = 0;
          runtimeState.message = `Gagal: ${err.message}`;
          runtimeState.lastSync.error = err.message;
          addLog('error', `[PO] ${err.message}`);
        } finally {
          runtimeState.isRunning = false;
          runtimeState.stopRequested = false;
          if (runtimeState.stage !== 'error') {
            runtimeState.stage = 'idle';
          }
        }
      })();

      return sendJson(res, 202, { ok: true, message: 'Automation Purchase Flow dimulai' });
    }

    // ==================== MODE 2: STOCK OPNAME ROUTES ====================
    if (req.method === 'POST' && urlPath === '/api/so/goto-page') {
      const session = await navigateToStockOpnamePage();
      addLog(
        session.soSessionReady ? 'success' : 'warn',
        `[SO] Navigasi Stock Opname: ${session.soReason}`
      );
      return sendJson(res, 200, { ok: true, session });
    }

    if (req.method === 'POST' && urlPath === '/api/so/scan-branches') {
      const page = getActivePage('so');
      const branches = await scanBranchesOnStockOpnamePage(page);
      soRuntimeState.branches = branches;
      addLog('success', `[SO] Berhasil memindai ${branches.length} opsi Branch dari halaman ESB.`);
      return sendJson(res, 200, { ok: true, branches });
    }

    if (req.method === 'POST' && urlPath === '/api/so/stop') {
      if (soRuntimeState.isRunning) {
        soRuntimeState.stopRequested = true;
        soRuntimeState.message = 'Menghentikan proses Stock Opname...';
        addLog('warn', '[SO] Permintaan Stop diterima.');
      }
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && urlPath === '/api/so/start') {
      if (soRuntimeState.isRunning || runtimeState.isRunning) {
        return sendJson(res, 409, {
          ok: false,
          error: 'Ada proses automation lain yang sedang berjalan di Chrome.'
        });
      }

      const body = await readJsonBody(req);
      const { opnameDate, branch = 'ALL' } = body;
      if (!opnameDate) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Tanggal akhir bulan Stock Opname wajib dipilih.'
        });
      }

      const page = getActivePage('so');

      soRuntimeState.isRunning = true;
      soRuntimeState.stopRequested = false;
      soRuntimeState.stage = 'starting';
      soRuntimeState.percent = 4;
      soRuntimeState.totalFound = 0;
      soRuntimeState.processedCount = 0;
      soRuntimeState.currentOpnameId = '';
      soRuntimeState.error = null;
      soRuntimeState.message = 'Memulai proses scan & export Stock Opname...';
      addLog(
        'info',
        `[SO] Memulai penarikan Stock Opname tanggal ${opnameDate} | Branch: ${branch}`
      );

      (async () => {
        try {
          const manifest = await runStockOpnameBatchScraper(page, {
            opnameDate,
            branch,
            shouldStop: () => soRuntimeState.stopRequested,
            onProgress: (p) => {
              if (p.stage) soRuntimeState.stage = p.stage;
              if (typeof p.percent === 'number') soRuntimeState.percent = p.percent;
              if (typeof p.totalFound === 'number') soRuntimeState.totalFound = p.totalFound;
              if (typeof p.processedCount === 'number')
                soRuntimeState.processedCount = p.processedCount;
              if (p.currentOpnameId) soRuntimeState.currentOpnameId = p.currentOpnameId;
              if (p.message) soRuntimeState.message = p.message;
            }
          });

          soRuntimeState.lastManifest = manifest;
          soRuntimeState.percent = 100;
          soRuntimeState.stage = 'idle';
          soRuntimeState.message = `Selesai! ${manifest.totalDocs} file SO (${manifest.totalItems} item) berhasil digabung & siap didownload.`;
          addLog(
            'success',
            `[SO] Selesai (${manifest.runId}): ${manifest.totalDocs} dokumen SO -> ${manifest.totalItems} baris item digabung ke ${manifest.excelFileName}`
          );
        } catch (err) {
          soRuntimeState.stage = 'error';
          soRuntimeState.percent = 0;
          soRuntimeState.error = err.message;
          soRuntimeState.message = `Gagal: ${err.message}`;
          addLog('error', `[SO] ${err.message}`);
        } finally {
          soRuntimeState.isRunning = false;
          soRuntimeState.stopRequested = false;
        }
      })();

      return sendJson(res, 202, { ok: true, message: 'Proses Stock Opname dimulai' });
    }

    if (req.method === 'GET' && urlPath === '/api/so/download/excel') {
      const runId = parsedUrl.searchParams.get('runId') || '';
      const runs = listSavedSoRuns(SO_EXPORTS_DIR);
      const target = runId ? runs.find((r) => r.runId === runId) : runs[0];
      if (!target) {
        return sendJson(res, 404, { ok: false, error: 'Belum ada hasil export Stock Opname.' });
      }
      return serveDownloadFile(
        res,
        target.excelPath,
        target.excelFileName,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
    }

    if (req.method === 'GET' && urlPath === '/api/so/download/json') {
      const runId = parsedUrl.searchParams.get('runId') || '';
      const runs = listSavedSoRuns(SO_EXPORTS_DIR);
      const target = runId ? runs.find((r) => r.runId === runId) : runs[0];
      if (!target) {
        return sendJson(res, 404, { ok: false, error: 'Belum ada hasil JSON Stock Opname.' });
      }
      return serveDownloadFile(
        res,
        target.jsonPath,
        target.jsonFileName,
        'application/json; charset=utf-8'
      );
    }

    return sendJson(res, 404, { ok: false, error: 'Endpoint API tidak ditemukan' });
  } catch (err) {
    addLog('error', err.message);
    if (urlPath.startsWith('/api/sheets/')) {
      runtimeState.lastSync.connected = false;
      runtimeState.lastSync.status = 'Gagal';
      runtimeState.lastSync.error = err.message;
    }
    return sendJson(res, 500, { ok: false, error: err.message });
  }
}

const server = http.createServer((req, res) => {
  if (req.url.startsWith('/api/')) {
    handleApi(req, res);
  } else {
    serveStaticFile(req.url, res);
  }
});

server.listen(PORT, HOST, () => {
  addLog('info', `Dashboard kontrol lokal aktif di http://${HOST}:${PORT}`);
  console.log(`=====================================================`);
  console.log(` ESB Local Automation Hub (Purchase Flow & Stock Opname)`);
  console.log(` Buka di browser: http://${HOST}:${PORT}`);
  console.log(`=====================================================`);
});
