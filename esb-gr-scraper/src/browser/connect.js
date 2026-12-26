const { chromium } = require('playwright-core');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');
const settings = require('../../config/settings.json');

const ENV_PATH = path.resolve(__dirname, '../../.env');
const DEFAULT_REPORT_URL = 'https://erp.esb.co.id/report/report-po-payment';
const DEFAULT_SO_URL = 'https://erp.esb.co.id/stock-opname';
const DEFAULT_MENU_URL = 'https://erp.esb.co.id/menu';
const DEFAULT_PP_URL = 'https://erp.esb.co.id/purchase-payment';

const browserInstances = {
  outlet: null,
  central: null
};

function normalizeProfile(profile) {
  return String(profile || '').toLowerCase() === 'central' ? 'central' : 'outlet';
}

function reloadEnv() {
  dotenv.config({ path: ENV_PATH, override: true });
}

function getReportUrl(profile = 'outlet') {
  reloadEnv();
  const p = normalizeProfile(profile);
  if (p === 'central' && process.env.ESB_REPORT_URL_CENTRAL) {
    return process.env.ESB_REPORT_URL_CENTRAL.trim();
  }
  return (process.env.ESB_REPORT_URL || DEFAULT_REPORT_URL).trim();
}

function getStockOpnameUrl(profile = 'outlet') {
  reloadEnv();
  const p = normalizeProfile(profile);
  if (p === 'central' && process.env.ESB_SO_URL_CENTRAL) {
    return process.env.ESB_SO_URL_CENTRAL.trim();
  }
  return (process.env.ESB_SO_URL || DEFAULT_SO_URL).trim();
}

function getMenuUrl(profile = 'outlet') {
  reloadEnv();
  const p = normalizeProfile(profile);
  if (p === 'central' && process.env.ESB_MENU_URL_CENTRAL) {
    return process.env.ESB_MENU_URL_CENTRAL.trim();
  }
  return (process.env.ESB_MENU_URL || DEFAULT_MENU_URL).trim();
}

function getPurchasePaymentUrl(profile = 'outlet') {
  reloadEnv();
  const p = normalizeProfile(profile);
  if (p === 'central' && process.env.ESB_PP_URL_CENTRAL) {
    return process.env.ESB_PP_URL_CENTRAL.trim();
  }
  return (process.env.ESB_PP_URL || DEFAULT_PP_URL).trim();
}

function getCdpUrl(profile = 'outlet') {
  reloadEnv();
  const p = normalizeProfile(profile);
  const raw =
    p === 'central'
      ? process.env.CDP_URL_CENTRAL || 'http://127.0.0.1:9223'
      : process.env.CDP_URL || 'http://127.0.0.1:9222';
  const url = raw.trim();
  const parsed = new URL(url);
  if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
    throw new Error('Keamanan: CDP_URL hanya boleh mengarah ke localhost / 127.0.0.1');
  }
  return url;
}

function getChromeProfileDir(profile = 'outlet') {
  const p = normalizeProfile(profile);
  return path.resolve(
    __dirname,
    p === 'central' ? '../../data/chrome-profile-central' : '../../data/chrome-profile'
  );
}

function launchChrome(initialMode = 'po', profile = 'outlet') {
  reloadEnv();
  const p = normalizeProfile(profile);
  const chromePath =
    process.env.CHROME_EXECUTABLE_PATH ||
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

  if (!fs.existsSync(chromePath)) {
    throw new Error(`Chrome tidak ditemukan di: ${chromePath}. Periksa CHROME_EXECUTABLE_PATH di .env`);
  }

  const profileDir = getChromeProfileDir(p);
  fs.mkdirSync(profileDir, { recursive: true });

  const cdpUrl = new URL(getCdpUrl(p));
  const port = cdpUrl.port || (p === 'central' ? '9223' : '9222');
  const targetUrl =
    initialMode === 'so'
      ? getStockOpnameUrl(p)
      : initialMode === 'menu'
      ? getMenuUrl(p)
      : initialMode === 'pp'
      ? getPurchasePaymentUrl(p)
      : getReportUrl(p);

  const child = spawn(
    chromePath,
    [
      `--remote-debugging-port=${port}`,
      '--remote-debugging-address=127.0.0.1',
      `--user-data-dir=${profileDir}`,
      targetUrl
    ],
    {
      detached: true,
      stdio: 'ignore'
    }
  );
  child.unref();

  return {
    launched: true,
    profile: p,
    port,
    profileDir,
    targetUrl
  };
}

function buildErrorSessionState(url, title, isEsbDomain, loggedIn, msg) {
  return {
    url,
    title,
    isEsbDomain,
    loggedIn,
    onReportPage: false,
    hasPeriodInput: false,
    sessionReady: false,
    onStockOpnamePage: false,
    hasSoDateInput: false,
    soSessionReady: false,
    onMenuPage: false,
    hasMenuSearchInput: false,
    menuSessionReady: false,
    onPpPage: false,
    hasPpCreateBtn: false,
    ppSessionReady: false,
    reason: msg,
    soReason: msg,
    menuReason: msg,
    ppReason: msg
  };
}

async function evaluateSessionState(page) {
  try {
    const url = page.url();
    const title = await page.title().catch(() => '');

    if (!url || url === 'about:blank' || url.startsWith('chrome://')) {
      return buildErrorSessionState(
        url,
        title,
        false,
        false,
        'Tab masih kosong — silakan buka & login ke https://erp.esb.co.id'
      );
    }

    const lowerUrl = url.toLowerCase();
    const isEsbDomain = lowerUrl.includes('erp.esb.co.id') || lowerUrl.includes('esb.co.id');
    const onReportPage = lowerUrl.includes('/report/report-po-payment');
    const onStockOpnamePage =
      lowerUrl.includes('/stock-opname') && !lowerUrl.includes('/stock-opname/view');
    const onMenuPage =
      /\/menu(\/index|\?|$|#)/.test(lowerUrl) && !lowerUrl.includes('/menu/update');
    const onPpPage =
      lowerUrl.includes('/purchase-payment') && !lowerUrl.includes('/purchase-payment/view');

    const loginSelectors = settings.selectors?.loginIndicators || ["input[type='password']"];
    let hasLoginForm = false;
    for (const sel of loginSelectors) {
      const count = await page.locator(sel).count().catch(() => 0);
      if (count > 0) {
        const visible = await page.locator(sel).first().isVisible().catch(() => false);
        if (visible) {
          hasLoginForm = true;
          break;
        }
      }
    }

    const isLoginUrl = /\/login|sign[\s-]?in/i.test(lowerUrl);
    const loggedIn = isEsbDomain && !hasLoginForm && !isLoginUrl;

    if (!isEsbDomain) {
      return buildErrorSessionState(
        url,
        title,
        false,
        false,
        'Tab aktif bukan erp.esb.co.id — silakan buka & login ESB terlebih dahulu'
      );
    }

    if (!loggedIn) {
      return buildErrorSessionState(
        url,
        title,
        true,
        false,
        'Belum login ESB — silakan login manual di Chrome terlebih dahulu'
      );
    }

    const periodSel = settings.selectors?.periodInput || '#popaymentreport-reportdate';
    const hasPeriodInput =
      onReportPage && (await page.locator(periodSel).count().catch(() => 0)) > 0;

    const hasSoDateInput =
      onStockOpnamePage &&
      (await page.locator('#trstockopnameheadform-stockopnamedate').count().catch(() => 0)) > 0;

    const hasMenuSearchInput =
      onMenuPage &&
      (await page.locator('#msmenu-menuname').count().catch(() => 0)) > 0;

    const hasPpCreateBtn =
      onPpPage &&
      ((await page.locator('#btn-toolbar-create').count().catch(() => 0)) > 0 ||
        lowerUrl.includes('/purchase-payment/create'));

    const poReason = !onReportPage
      ? 'Sudah login ESB, namun belum di halaman /report/report-po-payment. Klik "Ke Page Purchase Flow".'
      : hasPeriodInput
      ? 'Siap! Sudah login & berada di halaman Report PO Payment'
      : 'Berada di /report/report-po-payment tetapi input periode belum terlihat';

    const soReason = !onStockOpnamePage
      ? 'Sudah login ESB, namun belum di halaman /stock-opname. Klik "Ke Page Stock Opname".'
      : hasSoDateInput
      ? 'Siap! Sudah login & berada di halaman Stock Opname'
      : 'Berada di /stock-opname tetapi filter tanggal #trstockopnameheadform-stockopnamedate belum terlihat';

    const menuReason = !onMenuPage
      ? 'Sudah login ESB, namun belum di halaman /menu. Klik "Ke Page ESB Menu".'
      : hasMenuSearchInput
      ? 'Siap! Sudah login & berada di halaman ESB Menu (/menu)'
      : 'Berada di /menu tetapi input pencarian #msmenu-menuname belum terlihat';

    const ppReason = !onPpPage
      ? 'Sudah login ESB, namun belum di halaman /purchase-payment. Klik "Ke Page Purchase Payment".'
      : hasPpCreateBtn
      ? 'Siap! Sudah login & berada di halaman Purchase Payment (/purchase-payment)'
      : 'Berada di /purchase-payment tetapi tombol Create (#btn-toolbar-create) belum terlihat';

    return {
      url,
      title,
      isEsbDomain: true,
      loggedIn: true,
      onReportPage,
      hasPeriodInput,
      sessionReady: onReportPage && hasPeriodInput,
      onStockOpnamePage,
      hasSoDateInput,
      soSessionReady: onStockOpnamePage && hasSoDateInput,
      onMenuPage,
      hasMenuSearchInput,
      menuSessionReady: onMenuPage && hasMenuSearchInput,
      onPpPage,
      hasPpCreateBtn,
      ppSessionReady: onPpPage && hasPpCreateBtn,
      reason: poReason,
      soReason,
      menuReason,
      ppReason
    };
  } catch (err) {
    return buildErrorSessionState('', '', false, false, `Gagal memeriksa halaman: ${err.message}`);
  }
}

function isPageMatchesMode(urlStr, mode) {
  const u = String(urlStr || '').toLowerCase();
  if (mode === 'pp') {
    return u.includes('/purchase-payment') && !u.includes('/purchase-payment/view');
  }
  if (mode === 'menu') {
    return /\/menu(\/index|\?|$|#)/.test(u) && !u.includes('/menu/update');
  }
  if (mode === 'so') {
    return u.includes('/stock-opname') && !u.includes('/stock-opname/view');
  }
  if (mode === 'po') {
    return u.includes('/report/report-po-payment');
  }
  return false;
}

function pickBestPage(contexts, preferMode = null) {
  const allPages = [];
  for (const ctx of contexts) {
    for (const p of ctx.pages()) {
      try {
        if (!p.isClosed()) allPages.push(p);
      } catch (_) {}
    }
  }
  if (allPages.length === 0) return { allPages, selected: null };

  // 1. Prioritas tertinggi: tab yang URL-nya persis cocok dengan mode yang sedang aktif
  if (preferMode) {
    const modeMatch = allPages.find((p) => isPageMatchesMode(p.url(), preferMode));
    if (modeMatch) return { allPages, selected: modeMatch };
  }

  // 2. Prioritas kedua: tab ESB erp.esb.co.id yang sedang terbuka (ambil yang paling akhir dibuka / aktif)
  const esbPages = allPages.filter((p) => p.url().toLowerCase().includes('erp.esb.co.id'));
  if (esbPages.length > 0) {
    return { allPages, selected: esbPages[esbPages.length - 1] };
  }

  // 3. Fallback: tab non-blank pertama
  const nonBlank = allPages.find(
    (p) => p.url() && p.url() !== 'about:blank' && !p.url().startsWith('chrome://')
  );
  return { allPages, selected: nonBlank || allPages[0] };
}

async function ensureConnected(profile = 'outlet') {
  const p = normalizeProfile(profile);
  if (browserInstances[p] && browserInstances[p].isConnected()) {
    return browserInstances[p];
  }
  const cdpUrl = getCdpUrl(p);
  const instance = await chromium.connectOverCDP(cdpUrl, { timeout: 8000 });
  instance.on('disconnected', () => {
    browserInstances[p] = null;
  });
  browserInstances[p] = instance;
  return instance;
}

async function connectBrowser(profile = 'outlet', preferMode = null) {
  const p = normalizeProfile(profile);
  await ensureConnected(p);
  return getBrowserStatus(p, preferMode);
}

async function navigateToModeUrl(mode, targetUrl, profile = 'outlet') {
  const p = normalizeProfile(profile);
  // Auto-connect CDP jika belum terhubung agar tombol "Ke Page ..." langsung jalan 1 klik
  await ensureConnected(p);
  const page = getActivePage(mode, p);
  await page.bringToFront().catch(() => {});

  const currentUrl = String(page.url() || '').toLowerCase();
  const alreadyOnMode = isPageMatchesMode(currentUrl, mode);

  if (!alreadyOnMode) {
    await page.goto(targetUrl, {
      waitUntil: 'domcontentloaded',
      timeout: settings.pageTimeoutMs || 45000
    });
    await page.waitForTimeout(500);
  }
  await page.bringToFront().catch(() => {});
  return evaluateSessionState(page);
}

async function navigateToReportPage(profile = 'outlet') {
  return navigateToModeUrl('po', getReportUrl(profile), profile);
}

async function navigateToStockOpnamePage(profile = 'outlet') {
  return navigateToModeUrl('so', getStockOpnameUrl(profile), profile);
}

async function navigateToMenuPage(profile = 'outlet') {
  return navigateToModeUrl('menu', getMenuUrl(profile), profile);
}

async function navigateToPurchasePaymentPage(profile = 'outlet') {
  return navigateToModeUrl('pp', getPurchasePaymentUrl(profile), profile);
}

async function disconnectBrowser(profile = 'outlet') {
  const p = normalizeProfile(profile);
  if (browserInstances[p]) {
    try {
      await browserInstances[p].close();
    } catch (_) {}
    browserInstances[p] = null;
  }
  return { connected: false, profile: p };
}

async function getBrowserStatus(profile = 'outlet', preferMode = null) {
  const p = normalizeProfile(profile);
  const cdpUrl = getCdpUrl(p);
  const instance = browserInstances[p];
  if (!instance || !instance.isConnected()) {
    browserInstances[p] = null;
    return {
      profile: p,
      connected: false,
      cdpUrl,
      reportUrl: getReportUrl(p),
      stockOpnameUrl: getStockOpnameUrl(p),
      menuUrl: getMenuUrl(p),
      ppUrl: getPurchasePaymentUrl(p),
      tabCount: 0,
      activeTab: null
    };
  }

  const contexts = instance.contexts();
  const { allPages, selected } = pickBestPage(contexts, preferMode);
  const activeTab = selected ? await evaluateSessionState(selected) : null;

  return {
    profile: p,
    connected: true,
    cdpUrl,
    reportUrl: getReportUrl(p),
    stockOpnameUrl: getStockOpnameUrl(p),
    menuUrl: getMenuUrl(p),
    ppUrl: getPurchasePaymentUrl(p),
    tabCount: allPages.length,
    activeTab
  };
}

function getActivePage(preferMode = null, profile = 'outlet') {
  const p = normalizeProfile(profile);
  const instance = browserInstances[p];
  if (!instance || !instance.isConnected()) {
    throw new Error(
      `Browser ${p.toUpperCase()} belum terhubung (${getCdpUrl(p)}). Klik tombol Connect CDP terlebih dahulu.`
    );
  }
  const { selected } = pickBestPage(instance.contexts(), preferMode);
  if (!selected) {
    throw new Error(`Tidak ada tab yang terbuka di Chrome ${p.toUpperCase()}.`);
  }
  return selected;
}

module.exports = {
  normalizeProfile,
  connectBrowser,
  disconnectBrowser,
  getBrowserStatus,
  getActivePage,
  launchChrome,
  navigateToReportPage,
  navigateToStockOpnamePage,
  navigateToMenuPage,
  navigateToPurchasePaymentPage,
  evaluateSessionState,
  getReportUrl,
  getStockOpnameUrl,
  getMenuUrl,
  getPurchasePaymentUrl,
  getCdpUrl
};
