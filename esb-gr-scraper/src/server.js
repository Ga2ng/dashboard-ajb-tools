const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const http = require('http');
const fs = require('fs');
const { URL } = require('url');
const {
  normalizeProfile,
  connectBrowser,
  disconnectBrowser,
  getBrowserStatus,
  getActivePage,
  launchChrome,
  navigateToReportPage,
  navigateToStockOpnamePage,
  navigateToMenuPage,
  navigateToPurchasePaymentPage
} = require('./browser/connect');
const { inspectCurrentPage, scrapeGoodsReceipts } = require('./scraper/gr-scraper');
const {
  scanBranchesOnStockOpnamePage,
  runStockOpnameBatchScraper
} = require('./scraper/so-scraper');
const {
  MENU_LOGS_DIR,
  normalizeUploadedPriceJson,
  runMenuPriceUpdater,
  listSavedMenuPriceRuns
} = require('./scraper/menu-price-updater');
const {
  PP_LOGS_DIR,
  resolveBankAccountRule,
  buildAdditionalInfo,
  parsePurchasePaymentUpload,
  matchAndGroupWithDb,
  runPurchasePaymentInjector,
  listSavedPpRuns
} = require('./scraper/pp-injector');
const {
  getEndpointConfig,
  pingEndpoint,
  authGetStatus,
  authSaveConfig,
  authGenerateToken,
  authRevokeToken,
  fetchPoFlowRecordsFromDb
} = require('./services/sheets');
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

function createRuntimeState(profile) {
  return {
    profile,
    isRunning: false,
    stopRequested: false,
    stage: 'idle',
    percent: 0,
    message: 'Siap dijalankan',
    lastFile: null,
    lastResult: null,
    lastSync: {
      endpointConfigured: getEndpointConfig(profile).configured,
      connected: null,
      status: 'Belum diuji',
      sentCount: 0,
      error: null
    },
    logs: []
  };
}

function createSoRuntimeState(profile) {
  return {
    profile,
    isRunning: false,
    stopRequested: false,
    stage: 'idle',
    percent: 0,
    totalFound: 0,
    processedCount: 0,
    currentOpnameId: '',
    message: 'Siap menjalankan Stock Opname scraper',
    branches: profile === 'central' ? [] : [...KNOWN_16_OUTLETS],
    lastManifest: null,
    error: null
  };
}

function createMenuRuntimeState(profile) {
  return {
    profile,
    isRunning: false,
    stopRequested: false,
    stage: 'idle',
    percent: 0,
    totalMenus: 0,
    processedMenus: 0,
    failedCount: 0,
    currentMenuName: '',
    message: 'Siap upload JSON & update harga menu ESB',
    sourceFileName: '',
    uploadedSummary: null,
    uploadedGroupedMenus: [],
    itemStatuses: {},
    lastManifest: null,
    error: null
  };
}

function createPpRuntimeState(profile) {
  return {
    profile,
    isRunning: false,
    stopRequested: false,
    stage: 'idle',
    percent: 0,
    totalSuppliers: 0,
    processedSuppliers: 0,
    failedCount: 0,
    currentSupplierName: '',
    message: 'Siap upload JSON/Excel & cocokkan GR dengan DB_AJB_DASHBOARD',
    sourceFileName: '',
    uploadMetadata: null,
    matchedData: null,
    supplierStatuses: {},
    lastManifest: null,
    error: null,
    _parsedUpload: null,
    _dbCacheCentral: [],
    _dbCacheOutlet: []
  };
}

// State Mode 1: Purchase Flow per Profil (OUTLET vs CENTRAL terpisah penuh)
const runtimeStates = {
  outlet: createRuntimeState('outlet'),
  central: createRuntimeState('central')
};

// State Mode 2: Stock Opname per Profil (OUTLET vs CENTRAL terpisah penuh)
const soRuntimeStates = {
  outlet: createSoRuntimeState('outlet'),
  central: createSoRuntimeState('central')
};

// State Mode 3: Update Menu Price per Profil (OUTLET vs CENTRAL terpisah penuh)
const menuRuntimeStates = {
  outlet: createMenuRuntimeState('outlet'),
  central: createMenuRuntimeState('central')
};

// State Mode 4: Purchase Payment per Profil (OUTLET vs CENTRAL terpisah penuh)
const ppRuntimeStates = {
  outlet: createPpRuntimeState('outlet'),
  central: createPpRuntimeState('central')
};

function addLog(profile, level, message, meta = null) {
  const p = normalizeProfile(profile);
  const tag = p === 'central' ? '[CENTRAL]' : '[OUTLET]';
  const item = {
    time: new Date().toISOString(),
    profile: p,
    level,
    message: `${tag} ${message}`,
    meta
  };
  const state = runtimeStates[p];
  state.logs.unshift(item);
  if (state.logs.length > 150) {
    state.logs.length = 150;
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

function serveDownloadFile(res, filePath, downloadName, contentType, allowedDir = SO_EXPORTS_DIR) {
  const resolved = path.resolve(filePath);
  const allowedResolved = path.resolve(allowedDir);
  if (!resolved.startsWith(allowedResolved) || !fs.existsSync(resolved)) {
    return sendJson(res, 404, { ok: false, error: 'File hasil export/log tidak ditemukan.' });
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
  const queryProfile = parsedUrl.searchParams.get('profile');
  let activeProfile = normalizeProfile(queryProfile);

  try {
    if (req.method === 'GET' && urlPath === '/api/state') {
      const profile = activeProfile;
      const preferMode = parsedUrl.searchParams.get('mode') || null;
      const runtimeState = runtimeStates[profile];
      const soRuntimeState = soRuntimeStates[profile];
      const menuState = menuRuntimeStates[profile];
      const ppState = ppRuntimeStates[profile];
      const browser = await getBrowserStatus(profile, preferMode);
      const endpoint = getEndpointConfig(profile);
      const latestLocalExcel = findLatestLocalPurchaseFlowExcel(profile);
      const savedSoRuns = listSavedSoRuns(SO_EXPORTS_DIR);
      const savedMenuRuns = listSavedMenuPriceRuns();
      const savedPpRuns = listSavedPpRuns();
      runtimeState.lastSync.endpointConfigured = endpoint.configured;

      const { uploadedGroupedMenus: _omitGrouped, ...menuRuntimePublic } = menuState;
      const {
        _parsedUpload: _omitPpParsed,
        _dbCacheCentral: _omitDbC,
        _dbCacheOutlet: _omitDbO,
        ...ppRuntimePublic
      } = ppState;

      return sendJson(res, 200, {
        ok: true,
        profile,
        browser,
        endpoint: {
          profile,
          configured: endpoint.configured,
          urlPreview: endpoint.url
            ? endpoint.url.slice(0, 52) + '...'
            : profile === 'central'
            ? '(isi APPS_SCRIPT_URL_CENTRAL di .env)'
            : '(belum diisi di .env)'
        },
        latestLocalExcel: latestLocalExcel
          ? { name: latestLocalExcel.name, sizeBytes: latestLocalExcel.sizeBytes }
          : null,
        runtime: runtimeState,
        soRuntime: soRuntimeState,
        soSavedRuns: savedSoRuns,
        menuRuntime: menuRuntimePublic,
        menuSavedRuns: savedMenuRuns,
        ppRuntime: ppRuntimePublic,
        ppSavedRuns: savedPpRuns
      });
    }

    // ==================== BROWSER CDP ROUTES (PER PROFIL: OUTLET :9222 / CENTRAL :9223) ====================
    if (req.method === 'POST' && urlPath === '/api/browser/launch') {
      const body = await readJsonBody(req).catch(() => ({}));
      const profile = normalizeProfile(body.profile || queryProfile);
      activeProfile = profile;
      const mode =
        body.mode === 'so'
          ? 'so'
          : body.mode === 'menu'
          ? 'menu'
          : body.mode === 'pp'
          ? 'pp'
          : 'po';
      const info = launchChrome(mode, profile);
      addLog(
        profile,
        'info',
        `Chrome CDP (port ${info.port}) dibuka menuju ${info.targetUrl}. Silakan login ESB secara manual.`
      );
      return sendJson(res, 200, { ok: true, ...info });
    }

    if (req.method === 'POST' && urlPath === '/api/browser/connect') {
      const body = await readJsonBody(req).catch(() => ({}));
      const profile = normalizeProfile(body.profile || queryProfile);
      activeProfile = profile;
      const preferMode = body.mode || parsedUrl.searchParams.get('mode') || null;
      const status = await connectBrowser(profile, preferMode);
      addLog(
        profile,
        'success',
        `Terhubung ke Chrome CDP ${status.cdpUrl} (${status.tabCount} tab). URL aktif: ${status.activeTab?.url || '-'}`
      );
      return sendJson(res, 200, { ok: true, browser: status });
    }

    if (req.method === 'POST' && urlPath === '/api/browser/goto-report') {
      const body = await readJsonBody(req).catch(() => ({}));
      const profile = normalizeProfile(body.profile || queryProfile);
      activeProfile = profile;
      const session = await navigateToReportPage(profile);
      addLog(
        profile,
        session.sessionReady ? 'success' : 'warn',
        `Navigasi Purchase Report: ${session.reason}`
      );
      return sendJson(res, 200, { ok: true, session });
    }

    if (req.method === 'POST' && urlPath === '/api/browser/disconnect') {
      const body = await readJsonBody(req).catch(() => ({}));
      const profile = normalizeProfile(body.profile || queryProfile);
      activeProfile = profile;
      await disconnectBrowser(profile);
      addLog(profile, 'info', 'Koneksi CDP diputus dari dashboard.');
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && urlPath === '/api/browser/inspect') {
      const body = await readJsonBody(req).catch(() => ({}));
      const profile = normalizeProfile(body.profile || queryProfile);
      activeProfile = profile;
      const page = getActivePage('po', profile);
      const inspection = await inspectCurrentPage(page);
      addLog(
        profile,
        'info',
        `Inspeksi halaman PO: inputPeriod=${inspection.details.periodInputFound}, queue=${inspection.queuePreview.latestFiles.length} file.`
      );
      return sendJson(res, 200, { ok: true, inspection });
    }

    // ==================== MODE 1: PURCHASE FLOW ROUTES ====================
    if (req.method === 'POST' && urlPath === '/api/sheets/ping') {
      const body = await readJsonBody(req).catch(() => ({}));
      const profile = normalizeProfile(body.profile || queryProfile);
      activeProfile = profile;
      const runtimeState = runtimeStates[profile];

      addLog(profile, 'info', 'Menguji koneksi ke endpoint Google Apps Script...');
      const pong = await pingEndpoint(profile);
      runtimeState.lastSync.connected = true;
      runtimeState.lastSync.status = `Terhubung (${pong.spreadsheet_name || 'Spreadsheet OK'})`;
      runtimeState.lastSync.error = null;
      addLog(profile, 'success', `Koneksi Apps Script berhasil: ${pong.spreadsheet_name || 'OK'}`);
      return sendJson(res, 200, { ok: true, pong });
    }

    if (req.method === 'POST' && urlPath === '/api/sheets/import-latest-excel') {
      const body = await readJsonBody(req).catch(() => ({}));
      const profile = normalizeProfile(body.profile || queryProfile);
      activeProfile = profile;
      const runtimeState = runtimeStates[profile];

      if (runtimeState.isRunning) {
        return sendJson(res, 409, { ok: false, error: 'Proses Purchase Flow sedang berjalan.' });
      }

      const latestFile = findLatestLocalPurchaseFlowExcel(profile);
      if (!latestFile) {
        return sendJson(res, 404, {
          ok: false,
          error:
            profile === 'central'
              ? 'Tidak ditemukan file "Purchase Flow Report_*.xlsx" di folder data/downloads-central.'
              : 'Tidak ditemukan file "Purchase Flow Report_*.xlsx" di folder Downloads maupun data/downloads.'
        });
      }

      runtimeState.isRunning = true;
      runtimeState.stage = 'converting';
      runtimeState.percent = 25;
      runtimeState.message = `Membaca & mengonversi ${latestFile.name}...`;
      addLog(profile, 'info', `[PO] Mengonversi file lokal: ${latestFile.name}`);

      try {
        const parsedExcel = parsePurchaseFlowExcel(latestFile.fullPath, latestFile.name);
        const summary = await syncParsedExcelToSheets({
          parsedExcel,
          periodStart: parsedExcel.metadata.periodStart,
          periodEnd: parsedExcel.metadata.periodEnd,
          trigger: 'DASHBOARD',
          profile,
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
          profile,
          'success',
          `[PO] Import Excel ke Spreadsheet selesai (${summary.sync_id}): Total=${summary.total_found}, Baru=${summary.new_records}, Update=${summary.updated_records}, Dihapus=${summary.deleted_records || 0}`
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
      const body = await readJsonBody(req).catch(() => ({}));
      const profile = normalizeProfile(body.profile || queryProfile);
      activeProfile = profile;
      const runtimeState = runtimeStates[profile];

      if (runtimeState.isRunning) {
        runtimeState.stopRequested = true;
        runtimeState.message = 'Menghentikan proses Purchase Flow...';
        addLog(profile, 'warn', '[PO] Permintaan Stop diterima.');
      }
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && urlPath === '/api/scrape/start') {
      const body = await readJsonBody(req);
      const profile = normalizeProfile(body.profile || queryProfile);
      activeProfile = profile;
      const runtimeState = runtimeStates[profile];
      const soRuntimeState = soRuntimeStates[profile];
      const menuRuntimeState = menuRuntimeStates[profile];

      if (runtimeState.isRunning || soRuntimeState.isRunning || menuRuntimeState.isRunning) {
        return sendJson(res, 409, {
          ok: false,
          error: `Ada proses automation lain yang sedang berjalan di Chrome ${profile.toUpperCase()}.`
        });
      }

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

      const page = getActivePage('po', profile);

      runtimeState.isRunning = true;
      runtimeState.stopRequested = false;
      runtimeState.stage = 'starting';
      runtimeState.percent = 5;
      runtimeState.message = 'Memulai automation Report PO Payment ESB...';
      addLog(profile, 'info', `[PO] Memulai penarikan report periode ${periodStart} s/d ${periodEnd}`);

      (async () => {
        try {
          const parsedExcel = await scrapeGoodsReceipts(page, {
            periodStart,
            periodEnd,
            profile,
            shouldStop: () => runtimeState.stopRequested,
            onProgress: (p) => {
              if (p.stage) runtimeState.stage = p.stage;
              if (typeof p.percent === 'number') runtimeState.percent = p.percent;
              if (p.message) runtimeState.message = p.message;
            }
          });

          runtimeState.lastFile = parsedExcel.fileName;
          addLog(
            profile,
            'success',
            `[PO] Excel terunduh & dikonversi (${parsedExcel.fileName}): ${parsedExcel.stats.uniquePoCount} PO.`
          );

          if (syncToSheets && getEndpointConfig(profile).configured) {
            const summary = await syncParsedExcelToSheets({
              parsedExcel,
              periodStart,
              periodEnd,
              trigger: 'DASHBOARD',
              profile,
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
              profile,
              'success',
              `[PO] Sync Spreadsheet selesai (${summary.sync_id}): Baru=${summary.new_records}, Update=${summary.updated_records}, Dihapus=${summary.deleted_records || 0}`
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
          addLog(profile, 'error', `[PO] ${err.message}`);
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

    // ==================== DASHBOARD ONLINE AUTH & TOKEN ROUTES (GENERAL) ====================
    if (req.method === 'GET' && urlPath === '/api/auth/status') {
      const status = await authGetStatus();
      return sendJson(res, 200, status);
    }

    if (req.method === 'POST' && urlPath === '/api/auth/config') {
      const body = await readJsonBody(req);
      const status = await authSaveConfig({
        authEnabled: typeof body.authEnabled === 'boolean' ? body.authEnabled : undefined,
        ownerEmail: body.ownerEmail,
        username: body.username,
        password: body.password
      });
      addLog(
        activeProfile,
        'success',
        `[AUTH] Konfigurasi keamanan diperbarui (Aktif=${status.authEnabled}, Owner=${status.ownerEmail || '-'}, User=${status.permanentUser || '-'}).`
      );
      return sendJson(res, 200, status);
    }

    if (req.method === 'POST' && urlPath === '/api/auth/generate-token') {
      const body = await readJsonBody(req);
      const resTok = await authGenerateToken({
        ttlMinutes: Number(body.ttlMinutes || 15),
        label: body.label || 'Sesi Tamu'
      });
      addLog(
        activeProfile,
        'success',
        `[AUTH] Token sesi baru dibuat (${resTok.id}, durasi ${resTok.ttlMinutes} menit, label: ${resTok.label}).`
      );
      return sendJson(res, 200, resTok);
    }

    if (req.method === 'POST' && urlPath === '/api/auth/revoke-token') {
      const body = await readJsonBody(req);
      const status = await authRevokeToken(body.tokenId || '');
      addLog(activeProfile, 'warn', `[AUTH] Token sesi dicabut (${body.tokenId || '-'}).`);
      return sendJson(res, 200, status);
    }

    // ==================== MODE 2: STOCK OPNAME ROUTES ====================
    if (req.method === 'POST' && urlPath === '/api/so/goto-page') {
      const body = await readJsonBody(req).catch(() => ({}));
      const profile = normalizeProfile(body.profile || queryProfile);
      activeProfile = profile;
      const session = await navigateToStockOpnamePage(profile);
      addLog(
        profile,
        session.soSessionReady ? 'success' : 'warn',
        `[SO] Navigasi Stock Opname: ${session.soReason}`
      );
      return sendJson(res, 200, { ok: true, session });
    }

    if (req.method === 'POST' && urlPath === '/api/so/scan-branches') {
      const body = await readJsonBody(req).catch(() => ({}));
      const profile = normalizeProfile(body.profile || queryProfile);
      activeProfile = profile;
      const soRuntimeState = soRuntimeStates[profile];
      const page = getActivePage('so', profile);
      const branches = await scanBranchesOnStockOpnamePage(page);
      soRuntimeState.branches = branches;
      addLog(profile, 'success', `[SO] Berhasil memindai ${branches.length} opsi Branch dari halaman ESB.`);
      return sendJson(res, 200, { ok: true, branches });
    }

    if (req.method === 'POST' && urlPath === '/api/so/stop') {
      const body = await readJsonBody(req).catch(() => ({}));
      const profile = normalizeProfile(body.profile || queryProfile);
      activeProfile = profile;
      const soRuntimeState = soRuntimeStates[profile];
      if (soRuntimeState.isRunning) {
        soRuntimeState.stopRequested = true;
        soRuntimeState.message = 'Menghentikan proses Stock Opname...';
        addLog(profile, 'warn', '[SO] Permintaan Stop diterima.');
      }
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && urlPath === '/api/so/start') {
      const body = await readJsonBody(req);
      const profile = normalizeProfile(body.profile || queryProfile);
      activeProfile = profile;
      const runtimeState = runtimeStates[profile];
      const soRuntimeState = soRuntimeStates[profile];
      const menuRuntimeState = menuRuntimeStates[profile];

      if (soRuntimeState.isRunning || runtimeState.isRunning || menuRuntimeState.isRunning) {
        return sendJson(res, 409, {
          ok: false,
          error: `Ada proses automation lain yang sedang berjalan di Chrome ${profile.toUpperCase()}.`
        });
      }

      const { opnameDate, branch = 'ALL' } = body;
      if (!opnameDate) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Tanggal akhir bulan Stock Opname wajib dipilih.'
        });
      }

      const page = getActivePage('so', profile);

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
        profile,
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
            profile,
            'success',
            `[SO] Selesai (${manifest.runId}): ${manifest.totalDocs} dokumen SO -> ${manifest.totalItems} baris item digabung ke ${manifest.excelFileName}`
          );
        } catch (err) {
          soRuntimeState.stage = 'error';
          soRuntimeState.percent = 0;
          soRuntimeState.error = err.message;
          soRuntimeState.message = `Gagal: ${err.message}`;
          addLog(profile, 'error', `[SO] ${err.message}`);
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

    // ==================== MODE 3: UPDATE MENU PRICE ROUTES ====================
    if (req.method === 'POST' && urlPath === '/api/menu-price/goto-page') {
      const body = await readJsonBody(req).catch(() => ({}));
      const profile = normalizeProfile(body.profile || queryProfile);
      activeProfile = profile;
      const session = await navigateToMenuPage(profile);
      addLog(
        profile,
        session.menuSessionReady ? 'success' : 'warn',
        `[MENU] Navigasi ESB Menu: ${session.menuReason}`
      );
      return sendJson(res, 200, { ok: true, session });
    }

    if (req.method === 'POST' && urlPath === '/api/menu-price/upload') {
      const body = await readJsonBody(req);
      const profile = normalizeProfile(body.profile || queryProfile);
      activeProfile = profile;
      const menuState = menuRuntimeStates[profile];

      if (menuState.isRunning) {
        return sendJson(res, 409, {
          ok: false,
          error: 'Tidak dapat mengganti file JSON saat proses Update Menu Price sedang berjalan.'
        });
      }

      const fileName = String(body.fileName || 'menu-prices.json').trim() || 'menu-prices.json';
      let rawJson = body.jsonContent;
      if (typeof rawJson === 'string') {
        try {
          rawJson = JSON.parse(rawJson);
        } catch (parseErr) {
          return sendJson(res, 400, {
            ok: false,
            error: `File JSON tidak valid: ${parseErr.message}`
          });
        }
      }

      const normalized = normalizeUploadedPriceJson(rawJson);
      menuState.sourceFileName = fileName;
      menuState.uploadedGroupedMenus = normalized.groupedMenus;
      menuState.itemStatuses = {};
      menuState.uploadedSummary = {
        fileName,
        uploadedAt: new Date().toISOString(),
        totalMenus: normalized.totalMenus,
        totalEntries: normalized.totalEntries,
        parseWarnings: normalized.parseWarnings,
        previewMenus: normalized.groupedMenus.map((g) => ({
          menuName: g.menuName,
          entryCount: g.entries.length,
          sampleTargets: g.entries.slice(0, 4).map((e) => ({
            template: e.menuTemplateName || e.outlet || 'ALL',
            channel: e.channel || '(sesuai filter)',
            price: e.price
          }))
        }))
      };
      menuState.totalMenus = normalized.totalMenus;
      menuState.processedMenus = 0;
      menuState.failedCount = 0;
      menuState.currentMenuName = '';
      menuState.percent = 0;
      menuState.stage = 'idle';
      menuState.error = null;
      menuState.message = `File "${fileName}" siap: ${normalized.totalMenus} menu (${normalized.totalEntries} target harga).`;

      addLog(
        profile,
        'info',
        `[MENU] JSON diupload (${fileName}): ${normalized.totalMenus} menu, ${normalized.totalEntries} baris harga.`
      );
      return sendJson(res, 200, { ok: true, summary: menuState.uploadedSummary });
    }

    if (req.method === 'POST' && urlPath === '/api/menu-price/stop') {
      const body = await readJsonBody(req).catch(() => ({}));
      const profile = normalizeProfile(body.profile || queryProfile);
      activeProfile = profile;
      const menuState = menuRuntimeStates[profile];
      if (menuState.isRunning) {
        menuState.stopRequested = true;
        menuState.message = 'Menghentikan proses Update Menu Price setelah menu aktif selesai...';
        addLog(profile, 'warn', '[MENU] Permintaan Stop diterima.');
      }
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && urlPath === '/api/menu-price/start') {
      const body = await readJsonBody(req);
      const profile = normalizeProfile(body.profile || queryProfile);
      activeProfile = profile;
      const runtimeState = runtimeStates[profile];
      const soRuntimeState = soRuntimeStates[profile];
      const menuState = menuRuntimeStates[profile];

      if (menuState.isRunning || runtimeState.isRunning || soRuntimeState.isRunning) {
        return sendJson(res, 409, {
          ok: false,
          error: `Ada proses automation lain yang sedang berjalan di Chrome ${profile.toUpperCase()}.`
        });
      }

      if (!menuState.uploadedGroupedMenus || menuState.uploadedGroupedMenus.length === 0) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Upload file JSON daftar harga menu terlebih dahulu sebelum memulai.'
        });
      }

      const selectedChannels = Array.isArray(body.selectedChannels) ? body.selectedChannels : [];
      if (selectedChannels.length === 0) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Pilih minimal 1 mode channel (misal GRABFOOD, SHOPEEFOOD, TAKEAWAY, atau DINE IN).'
        });
      }

      const selectedTemplates = Array.isArray(body.selectedTemplates)
        ? body.selectedTemplates.map((t) => String(t || '').trim()).filter(Boolean)
        : [];
      if (selectedTemplates.length === 0) {
        return sendJson(res, 400, {
          ok: false,
          error: 'WAJIB centang minimal 1 Branch / Menu Template spesifik sebelum inject harga!'
        });
      }

      const setActiveOnUpdate = body.setActiveOnUpdate !== false;
      const dryRun = Boolean(body.dryRun);
      const selectedMenuNames = Array.isArray(body.selectedMenuNames)
        ? body.selectedMenuNames.map((n) => String(n || '').trim().toUpperCase()).filter(Boolean)
        : [];

      let targetGroupedMenus = menuState.uploadedGroupedMenus;
      if (selectedMenuNames.length > 0) {
        const nameSet = new Set(selectedMenuNames);
        targetGroupedMenus = menuState.uploadedGroupedMenus.filter((g) =>
          nameSet.has(String(g.menuName || '').trim().toUpperCase())
        );
        if (targetGroupedMenus.length === 0) {
          return sendJson(res, 400, {
            ok: false,
            error: 'Item menu yang dipilih tidak ditemukan pada file JSON yang diupload.'
          });
        }
      }

      const page = getActivePage('menu', profile);

      menuState.isRunning = true;
      menuState.stopRequested = false;
      menuState.stage = 'starting';
      menuState.percent = 2;
      menuState.totalMenus = targetGroupedMenus.length;
      menuState.processedMenus = 0;
      menuState.failedCount = 0;
      menuState.currentMenuName = '';
      menuState.error = null;
      menuState.message = dryRun
        ? `Memulai SIMULASI (Dry Run) ${targetGroupedMenus.length} menu...`
        : `Memulai Update ${targetGroupedMenus.length} menu ke ESB...`;

      addLog(
        profile,
        'info',
        `[MENU] Mulai ${dryRun ? '[DRY RUN] ' : ''}Update Menu Price (${targetGroupedMenus.length}/${menuState.uploadedGroupedMenus.length} menu) | Channel: ${selectedChannels.join(', ')} | Branch (${selectedTemplates.length}): ${selectedTemplates.join(', ')}`
      );

      (async () => {
        try {
          const { runData, manifest } = await runMenuPriceUpdater(page, {
            groupedMenus: targetGroupedMenus,
            selectedChannels,
            selectedTemplates,
            setActiveOnUpdate,
            dryRun,
            sourceFileName: menuState.sourceFileName || 'upload.json',
            profile,
            shouldStop: () => menuState.stopRequested,
            onProgress: (p) => {
              if (p.stage) menuState.stage = p.stage;
              if (typeof p.percent === 'number') menuState.percent = p.percent;
              if (typeof p.totalMenus === 'number') menuState.totalMenus = p.totalMenus;
              if (typeof p.processedMenus === 'number') menuState.processedMenus = p.processedMenus;
              if (p.currentMenuName !== undefined) menuState.currentMenuName = p.currentMenuName;
              if (p.message) menuState.message = p.message;
              if (p.lastItemResult && p.lastItemResult.menuName) {
                const key = String(p.lastItemResult.menuName).trim().toUpperCase();
                menuState.itemStatuses[key] = {
                  ...p.lastItemResult,
                  updatedAt: new Date().toISOString()
                };
              }
            }
          });

          menuState.lastManifest = manifest;
          menuState.processedMenus = runData.summary.processedMenus;
          menuState.failedCount =
            (runData.summary.failedMenus || 0) + (runData.summary.notFoundMenus || 0);
          menuState.percent = runData.stoppedByUser
            ? Math.round((runData.summary.processedMenus / Math.max(1, runData.summary.totalMenus)) * 100)
            : 100;
          menuState.stage = 'idle';
          menuState.message = runData.stoppedByUser
            ? `Dihentikan oleh user (${runData.summary.processedMenus}/${runData.summary.totalMenus} menu). Backup log tersimpan (${manifest.runId}).`
            : `${dryRun ? '[DRY RUN] ' : ''}Selesai! ${runData.summary.savedMenus}/${runData.summary.totalMenus} menu (${runData.summary.totalTemplatesUpdated} template). Backup log tersimpan (${manifest.runId}).`;

          addLog(
            profile,
            runData.stoppedByUser || menuState.failedCount > 0 ? 'warn' : 'success',
            `[MENU] ${dryRun ? '[DRY RUN] ' : ''}${runData.stoppedByUser ? 'Dihentikan' : 'Selesai'} (${manifest.runId}): Saved=${runData.summary.savedMenus}, Template=${runData.summary.totalTemplatesUpdated}, Gagal=${runData.summary.failedMenus}, NotFound=${runData.summary.notFoundMenus}. Backup tersimpan.`
          );
        } catch (err) {
          menuState.stage = 'error';
          menuState.percent = 0;
          menuState.error = err.message;
          menuState.message = `Gagal: ${err.message}`;
          addLog(profile, 'error', `[MENU] ${err.message}`);
        } finally {
          menuState.isRunning = false;
          menuState.stopRequested = false;
        }
      })();

      return sendJson(res, 202, { ok: true, message: 'Proses Update Menu Price dimulai' });
    }

    if (req.method === 'GET' && urlPath === '/api/menu-price/download/json') {
      const runId = parsedUrl.searchParams.get('runId') || '';
      const runs = listSavedMenuPriceRuns();
      const target = runId ? runs.find((r) => r.runId === runId) : runs[0];
      if (!target) {
        return sendJson(res, 404, { ok: false, error: 'Belum ada backup log JSON Update Menu Price.' });
      }
      return serveDownloadFile(
        res,
        target.jsonPath,
        target.jsonFileName,
        'application/json; charset=utf-8',
        MENU_LOGS_DIR
      );
    }

    if (req.method === 'GET' && urlPath === '/api/menu-price/download/csv') {
      const runId = parsedUrl.searchParams.get('runId') || '';
      const runs = listSavedMenuPriceRuns();
      const target = runId ? runs.find((r) => r.runId === runId) : runs[0];
      if (!target) {
        return sendJson(res, 404, { ok: false, error: 'Belum ada audit log CSV Update Menu Price.' });
      }
      return serveDownloadFile(
        res,
        target.csvPath,
        target.csvFileName,
        'text/csv; charset=utf-8',
        MENU_LOGS_DIR
      );
    }

    // ==================== MODE 4: PURCHASE PAYMENT (PP) ROUTES ====================
    if (req.method === 'POST' && urlPath === '/api/pp/goto-page') {
      const body = await readJsonBody(req).catch(() => ({}));
      const profile = normalizeProfile(body.profile || queryProfile);
      activeProfile = profile;
      const session = await navigateToPurchasePaymentPage(profile);
      addLog(
        profile,
        session.ppSessionReady ? 'success' : 'warn',
        `[PP] Navigasi Purchase Payment: ${session.ppReason}`
      );
      return sendJson(res, 200, { ok: true, session });
    }

    if (req.method === 'POST' && urlPath === '/api/pp/upload-and-match') {
      const body = await readJsonBody(req);
      const profile = normalizeProfile(body.profile || queryProfile);
      activeProfile = profile;
      const ppState = ppRuntimeStates[profile];

      if (ppState.isRunning) {
        return sendJson(res, 409, {
          ok: false,
          error: 'Proses Purchase Payment sedang berjalan.'
        });
      }

      const fileName = String(body.fileName || 'pp-upload.json').trim() || 'pp-upload.json';
      const parsedUpload = parsePurchasePaymentUpload({
        fileName,
        jsonContent: body.jsonContent,
        excelBase64: body.excelBase64
      });

      addLog(
        profile,
        'info',
        `[PP] File "${fileName}" dibaca (${parsedUpload.totalRows} GR). Menarik database CENTRAL_PO_FLOW_DATA & PO_FLOW_DATA dari DB_AJB_DASHBOARD...`
      );

      // Tarik kedua sheet (CENTRAL_PO_FLOW_DATA & PO_FLOW_DATA) secara paralel dari DB_AJB_DASHBOARD
      const [dbCentralRes, dbOutletRes] = await Promise.all([
        fetchPoFlowRecordsFromDb('central').catch(() => ({ records: [] })),
        fetchPoFlowRecordsFromDb('outlet').catch(() => ({ records: [] }))
      ]);

      const matched = matchAndGroupWithDb({
        parsedUpload,
        dbRecordsCentral: dbCentralRes.records || [],
        dbRecordsOutlet: dbOutletRes.records || [],
        profile,
        paymentDateYmd: body.paymentDateYmd || '',
        overrideTaxType: body.overrideTaxType || '',
        overrideEntityCode: body.overrideEntityCode || '',
        overridePrepareBy: body.overridePrepareBy || '',
        overrideBankAccount: body.overrideBankAccount || '',
        overrideAdditionalInfo: body.overrideAdditionalInfo || ''
      });

      ppState._parsedUpload = parsedUpload;
      ppState._dbCacheCentral = dbCentralRes.records || [];
      ppState._dbCacheOutlet = dbOutletRes.records || [];
      ppState.sourceFileName = fileName;
      ppState.uploadMetadata = parsedUpload.metadata;
      ppState.matchedData = matched;
      ppState.supplierStatuses = {};
      ppState.totalSuppliers = matched.stats.totalSuppliers;
      ppState.processedSuppliers = 0;
      ppState.failedCount = 0;
      ppState.currentSupplierName = '';
      ppState.percent = 0;
      ppState.stage = 'idle';
      ppState.error = null;
      ppState.message = `Siap! ${matched.stats.readySuppliers}/${matched.stats.totalSuppliers} supplier siap PP (${matched.stats.readyCount}/${matched.stats.totalRows} GR sudah PI). Bank: ${matched.config.bankAccount}.`;

      addLog(
        profile,
        'success',
        `[PP] Analisa DB selesai (${fileName}): ${matched.stats.totalSuppliers} supplier | Siap PI=${matched.stats.readyCount}, Belum PI=${matched.stats.noPiCount}, Sudah PP=${matched.stats.alreadyPpCount}, Tidak di DB=${matched.stats.notInDbCount}.`
      );

      return sendJson(res, 200, {
        ok: true,
        metadata: parsedUpload.metadata,
        matched
      });
    }

    if (req.method === 'POST' && urlPath === '/api/pp/recompute') {
      const body = await readJsonBody(req);
      const profile = normalizeProfile(body.profile || queryProfile);
      activeProfile = profile;
      const ppState = ppRuntimeStates[profile];

      if (!ppState._parsedUpload) {
        const taxType = body.overrideTaxType || 'NON_PPN';
        const entityCode = body.overrideEntityCode || 'AJB';
        const bankAccount = body.overrideBankAccount || resolveBankAccountRule(taxType, entityCode);
        const additionalInfo =
          body.overrideAdditionalInfo ||
          buildAdditionalInfo({
            paymentDateYmd: body.paymentDateYmd || '',
            taxType,
            entityCode,
            prepareBy: body.overridePrepareBy || 'PUTRI'
          });
        return sendJson(res, 200, {
          ok: true,
          previewOnly: true,
          config: { taxType, entityCode, bankAccount, additionalInfo }
        });
      }

      const matched = matchAndGroupWithDb({
        parsedUpload: ppState._parsedUpload,
        dbRecordsCentral: ppState._dbCacheCentral || [],
        dbRecordsOutlet: ppState._dbCacheOutlet || [],
        profile,
        paymentDateYmd: body.paymentDateYmd || '',
        overrideTaxType: body.overrideTaxType || '',
        overrideEntityCode: body.overrideEntityCode || '',
        overridePrepareBy: body.overridePrepareBy || '',
        overrideBankAccount: body.overrideBankAccount || '',
        overrideAdditionalInfo: body.overrideAdditionalInfo || ''
      });
      ppState.matchedData = matched;
      return sendJson(res, 200, { ok: true, matched });
    }

    if (req.method === 'POST' && urlPath === '/api/pp/stop') {
      const body = await readJsonBody(req).catch(() => ({}));
      const profile = normalizeProfile(body.profile || queryProfile);
      activeProfile = profile;
      const ppState = ppRuntimeStates[profile];
      if (ppState.isRunning) {
        ppState.stopRequested = true;
        ppState.message = 'Menghentikan proses Purchase Payment setelah supplier aktif selesai...';
        addLog(profile, 'warn', '[PP] Permintaan Stop diterima.');
      }
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === 'POST' && urlPath === '/api/pp/start') {
      const body = await readJsonBody(req);
      const profile = normalizeProfile(body.profile || queryProfile);
      activeProfile = profile;
      const runtimeState = runtimeStates[profile];
      const soRuntimeState = soRuntimeStates[profile];
      const menuState = menuRuntimeStates[profile];
      const ppState = ppRuntimeStates[profile];

      if (ppState.isRunning || runtimeState.isRunning || soRuntimeState.isRunning || menuState.isRunning) {
        return sendJson(res, 409, {
          ok: false,
          error: `Ada proses automation lain yang sedang berjalan di Chrome ${profile.toUpperCase()}.`
        });
      }

      if (!ppState.matchedData || !ppState.matchedData.supplierGroups || ppState.matchedData.supplierGroups.length === 0) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Upload JSON/Excel dan cocokkan dengan DB_AJB_DASHBOARD terlebih dahulu.'
        });
      }

      const paymentDateYmd = String(body.paymentDateYmd || '').trim();
      if (!paymentDateYmd) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Tanggal Payment wajib dipilih di dashboard sebelum inject.'
        });
      }

      const dryRun = Boolean(body.dryRun);
      const stopBeforeSave = Boolean(body.stopBeforeSave);
      const abortOnSubtotalMismatch = body.abortOnSubtotalMismatch !== false;

      // Recompute bankAccount & additionalInfo terbaru sebelum eksekusi
      const latestMatched = matchAndGroupWithDb({
        parsedUpload: ppState._parsedUpload,
        dbRecordsCentral: ppState._dbCacheCentral || [],
        dbRecordsOutlet: ppState._dbCacheOutlet || [],
        profile,
        paymentDateYmd,
        overrideTaxType: body.overrideTaxType || '',
        overrideEntityCode: body.overrideEntityCode || '',
        overridePrepareBy: body.overridePrepareBy || '',
        overrideBankAccount: body.overrideBankAccount || '',
        overrideAdditionalInfo: body.overrideAdditionalInfo || ''
      });
      ppState.matchedData = latestMatched;

      const selectedSupplierKeys = Array.isArray(body.selectedSupplierKeys)
        ? body.selectedSupplierKeys.map((k) => String(k || '').trim().toUpperCase()).filter(Boolean)
        : [];

      let targetGroups = latestMatched.supplierGroups;
      if (selectedSupplierKeys.length > 0) {
        const keySet = new Set(selectedSupplierKeys);
        targetGroups = latestMatched.supplierGroups.filter((g) => keySet.has(g.supplierKey));
      }
      if (targetGroups.length === 0) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Pilih minimal 1 supplier untuk di-inject.'
        });
      }

      const page = dryRun ? null : getActivePage('pp', profile);

      ppState.isRunning = true;
      ppState.stopRequested = false;
      ppState.stage = 'starting';
      ppState.percent = 2;
      ppState.totalSuppliers = targetGroups.length;
      ppState.processedSuppliers = 0;
      ppState.failedCount = 0;
      ppState.currentSupplierName = '';
      ppState.error = null;
      ppState.message = dryRun
        ? `Memulai SIMULASI (Dry Run) ${targetGroups.length} supplier...`
        : `Memulai Inject Purchase Payment (${targetGroups.length} supplier)...`;

      addLog(
        profile,
        'info',
        `[PP] Mulai ${dryRun ? '[DRY RUN] ' : stopBeforeSave ? '[REVIEW MODE] ' : ''}Purchase Payment (${targetGroups.length} supplier) | Tgl: ${paymentDateYmd} | Bank: ${latestMatched.config.bankAccount} | Info: ${latestMatched.config.additionalInfo}`
      );

      (async () => {
        try {
          const { runData, manifest } = await runPurchasePaymentInjector(page, {
            supplierGroups: targetGroups,
            paymentDateYmd,
            bankAccount: latestMatched.config.bankAccount,
            additionalInfo: latestMatched.config.additionalInfo,
            dryRun,
            stopBeforeSave,
            abortOnSubtotalMismatch,
            sourceFileName: ppState.sourceFileName || 'pp-upload.json',
            profile,
            shouldStop: () => ppState.stopRequested,
            onProgress: (p) => {
              if (p.stage) ppState.stage = p.stage;
              if (typeof p.percent === 'number') ppState.percent = p.percent;
              if (typeof p.totalSuppliers === 'number') ppState.totalSuppliers = p.totalSuppliers;
              if (typeof p.processedSuppliers === 'number') ppState.processedSuppliers = p.processedSuppliers;
              if (p.currentSupplierName !== undefined) ppState.currentSupplierName = p.currentSupplierName;
              if (p.message) ppState.message = p.message;
              if (p.lastSupplierResult && p.lastSupplierResult.supplierKey) {
                ppState.supplierStatuses[p.lastSupplierResult.supplierKey] = {
                  ...p.lastSupplierResult,
                  updatedAt: new Date().toISOString()
                };
              }
            }
          });

          ppState.lastManifest = manifest;
          ppState.processedSuppliers = runData.summary.processedSuppliers;
          ppState.failedCount = runData.summary.failedSuppliers || 0;
          ppState.percent = runData.stoppedByUser
            ? Math.round((runData.summary.processedSuppliers / Math.max(1, runData.summary.totalSuppliers)) * 100)
            : 100;
          ppState.stage = 'idle';
          ppState.message = runData.stoppedByUser
            ? `Dihentikan oleh user (${runData.summary.processedSuppliers}/${runData.summary.totalSuppliers} supplier). Log tersimpan (${manifest.runId}).`
            : `${dryRun ? '[DRY RUN] ' : ''}Selesai! ${runData.summary.savedSuppliers}/${runData.summary.totalSuppliers} supplier diproses. Log tersimpan (${manifest.runId}).`;

          addLog(
            profile,
            runData.stoppedByUser || ppState.failedCount > 0 ? 'warn' : 'success',
            `[PP] ${dryRun ? '[DRY RUN] ' : ''}${runData.stoppedByUser ? 'Dihentikan' : 'Selesai'} (${manifest.runId}): Berhasil=${runData.summary.savedSuppliers}, Dilewati=${runData.summary.skippedSuppliers}, Gagal=${runData.summary.failedSuppliers}.`
          );
        } catch (err) {
          ppState.stage = 'error';
          ppState.percent = 0;
          ppState.error = err.message;
          ppState.message = `Gagal: ${err.message}`;
          addLog(profile, 'error', `[PP] ${err.message}`);
        } finally {
          ppState.isRunning = false;
          ppState.stopRequested = false;
        }
      })();

      return sendJson(res, 202, { ok: true, message: 'Proses Purchase Payment dimulai' });
    }

    if (req.method === 'GET' && urlPath === '/api/pp/download/json') {
      const runId = parsedUrl.searchParams.get('runId') || '';
      const runs = listSavedPpRuns();
      const target = runId ? runs.find((r) => r.runId === runId) : runs[0];
      if (!target) {
        return sendJson(res, 404, { ok: false, error: 'Belum ada log JSON Purchase Payment.' });
      }
      return serveDownloadFile(
        res,
        target.jsonPath,
        target.jsonFileName,
        'application/json; charset=utf-8',
        PP_LOGS_DIR
      );
    }

    if (req.method === 'GET' && urlPath === '/api/pp/download/csv') {
      const runId = parsedUrl.searchParams.get('runId') || '';
      const runs = listSavedPpRuns();
      const target = runId ? runs.find((r) => r.runId === runId) : runs[0];
      if (!target) {
        return sendJson(res, 404, { ok: false, error: 'Belum ada audit CSV Purchase Payment.' });
      }
      return serveDownloadFile(
        res,
        target.csvPath,
        target.csvFileName,
        'text/csv; charset=utf-8',
        PP_LOGS_DIR
      );
    }

    return sendJson(res, 404, { ok: false, error: 'Endpoint API tidak ditemukan' });
  } catch (err) {
    addLog(activeProfile, 'error', err.message);
    if (urlPath.startsWith('/api/sheets/')) {
      const st = runtimeStates[activeProfile];
      st.lastSync.connected = false;
      st.lastSync.status = 'Gagal';
      st.lastSync.error = err.message;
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
  addLog('outlet', 'info', `Dashboard kontrol lokal aktif di http://${HOST}:${PORT}`);
  console.log(`=====================================================`);
  console.log(` ESB Local Automation Hub (OUTLET :9222 & CENTRAL :9223)`);
  console.log(` Buka di browser: http://${HOST}:${PORT}`);
  console.log(`=====================================================`);
});
