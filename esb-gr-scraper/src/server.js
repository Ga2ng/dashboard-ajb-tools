const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const http = require('http');
const fs = require('fs');
const {
  connectBrowser,
  disconnectBrowser,
  getBrowserStatus,
  getActivePage,
  launchChrome,
  navigateToReportPage
} = require('./browser/connect');
const { inspectCurrentPage, scrapeGoodsReceipts } = require('./scraper/gr-scraper');
const { getEndpointConfig, pingEndpoint } = require('./services/sheets');
const {
  parsePurchaseFlowExcel,
  findLatestLocalPurchaseFlowExcel
} = require('./services/excel-parser');
const { syncParsedExcelToSheets, appendFileLog } = require('./services/sync');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const DASHBOARD_DIR = path.resolve(__dirname, '../dashboard');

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

function addLog(level, message, meta = null) {
  const item = {
    time: new Date().toISOString(),
    level,
    message,
    meta
  };
  runtimeState.logs.unshift(item);
  if (runtimeState.logs.length > 120) {
    runtimeState.logs.length = 120;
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

async function handleApi(req, res) {
  const urlPath = req.url.split('?')[0];

  try {
    if (req.method === 'GET' && urlPath === '/api/state') {
      const browser = await getBrowserStatus();
      const endpoint = getEndpointConfig();
      const latestLocalExcel = findLatestLocalPurchaseFlowExcel();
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
        runtime: runtimeState
      });
    }

    if (req.method === 'POST' && urlPath === '/api/browser/launch') {
      const info = launchChrome();
      addLog(
        'info',
        `Chrome CDP dibuka menuju ${info.targetUrl}. Silakan login ESB secara manual lalu buka halaman Report PO Payment.`
      );
      return sendJson(res, 200, { ok: true, ...info });
    }

    if (req.method === 'POST' && urlPath === '/api/browser/connect') {
      const status = await connectBrowser();
      addLog(
        status.activeTab?.sessionReady ? 'success' : 'info',
        `Terhubung ke Chrome CDP (${status.tabCount} tab). ${status.activeTab?.reason || ''}`
      );
      return sendJson(res, 200, { ok: true, browser: status });
    }

    if (req.method === 'POST' && urlPath === '/api/browser/goto-report') {
      const session = await navigateToReportPage();
      addLog(
        session.sessionReady ? 'success' : 'warn',
        `Navigasi ke halaman report: ${session.reason}`
      );
      return sendJson(res, 200, { ok: true, session });
    }

    if (req.method === 'POST' && urlPath === '/api/browser/disconnect') {
      await disconnectBrowser();
      addLog('info', 'Koneksi CDP diputus dari dashboard.');
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && urlPath === '/api/browser/inspect') {
      const page = getActivePage();
      const inspection = await inspectCurrentPage(page);
      addLog(
        'info',
        `Inspeksi halaman: inputPeriod=${inspection.details.periodInputFound}, showReport=${inspection.details.showReportFound}, queue=${inspection.queuePreview.latestFiles.length} file.`
      );
      return sendJson(res, 200, { ok: true, inspection });
    }

    if (req.method === 'POST' && urlPath === '/api/sheets/ping') {
      addLog('info', 'Menguji koneksi ke endpoint Google Apps Script...');
      const pong = await pingEndpoint();
      runtimeState.lastSync.connected = true;
      runtimeState.lastSync.status = `Terhubung (${pong.spreadsheet_name || 'Spreadsheet OK'})`;
      runtimeState.lastSync.error = null;
      addLog('success', `Koneksi Apps Script berhasil: ${pong.spreadsheet_name || 'OK'}`);
      return sendJson(res, 200, { ok: true, pong });
    }

    // Konversi & kirim langsung dari file Excel Purchase Flow Report terbaru yang ada di komputer
    if (req.method === 'POST' && urlPath === '/api/sheets/import-latest-excel') {
      if (runtimeState.isRunning) {
        return sendJson(res, 409, { ok: false, error: 'Ada proses yang sedang berjalan.' });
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
      addLog('info', `Mengonversi file lokal: ${latestFile.name}`);

      try {
        const parsedExcel = parsePurchaseFlowExcel(latestFile.fullPath, latestFile.name);
        addLog(
          'info',
          `Excel terbaca (${parsedExcel.metadata.periodText || '-'}): ${parsedExcel.stats.uniquePoCount} PO (${parsedExcel.stats.belumGrCount} Belum GR, ${parsedExcel.stats.sudahGrCount} Sudah GR).`
        );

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
        runtimeState.message = `Selesai! ${summary.sent_records} PO dikirim (${summary.belum_gr_count} Belum GR).`;
        addLog(
          'success',
          `Import Excel ke Spreadsheet selesai (${summary.sync_id}): Total=${summary.total_found}, Belum GR=${summary.belum_gr_count}, Baru=${summary.new_records}, Update=${summary.updated_records}, Tetap=${summary.unchanged_records}`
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
        runtimeState.message = 'Menghentikan proses automation...';
        addLog('warn', 'Permintaan Stop diterima.');
      }
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && urlPath === '/api/scrape/start') {
      if (runtimeState.isRunning) {
        return sendJson(res, 409, { ok: false, error: 'Proses penarikan sedang berjalan.' });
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

      const page = getActivePage();

      runtimeState.isRunning = true;
      runtimeState.stopRequested = false;
      runtimeState.stage = 'starting';
      runtimeState.percent = 5;
      runtimeState.message = 'Memulai automation Report PO Payment ESB...';
      addLog('info', `Memulai penarikan report periode ${periodStart} s/d ${periodEnd}`);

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
            `Excel terunduh & dikonversi (${parsedExcel.fileName}): ${parsedExcel.stats.uniquePoCount} PO (${parsedExcel.stats.belumGrCount} Belum GR, ${parsedExcel.stats.sudahGrCount} Sudah GR).`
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
            runtimeState.message = `Selesai! ${summary.sent_records} PO disinkronkan (${summary.belum_gr_count} Belum GR).`;
            addLog(
              'success',
              `Sync Spreadsheet selesai (${summary.sync_id}): Baru=${summary.new_records}, Update=${summary.updated_records}, Tetap=${summary.unchanged_records}`
            );
          } else {
            runtimeState.lastResult = {
              total_found: parsedExcel.stats.uniquePoCount,
              belum_gr_count: parsedExcel.stats.belumGrCount,
              sudah_gr_count: parsedExcel.stats.sudahGrCount,
              new_records: 0,
              updated_records: 0,
              unchanged_records: 0,
              failed_records: 0
            };
            runtimeState.percent = 100;
            runtimeState.message = `Excel berhasil dikonversi (${parsedExcel.stats.uniquePoCount} PO), namun APPS_SCRIPT_URL belum diatur.`;
            addLog('warn', 'APPS_SCRIPT_URL belum diatur di .env — hanya konversi lokal.');
          }
        } catch (err) {
          runtimeState.stage = 'error';
          runtimeState.percent = 0;
          runtimeState.message = `Gagal: ${err.message}`;
          runtimeState.lastSync.error = err.message;
          addLog('error', err.message);
        } finally {
          runtimeState.isRunning = false;
          runtimeState.stopRequested = false;
          if (runtimeState.stage !== 'error') {
            runtimeState.stage = 'idle';
          }
        }
      })();

      return sendJson(res, 202, { ok: true, message: 'Automation dimulai' });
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
  console.log(` ESB PO-GR Automation - Local Control Panel`);
  console.log(` Buka di browser: http://${HOST}:${PORT}`);
  console.log(`=====================================================`);
});
