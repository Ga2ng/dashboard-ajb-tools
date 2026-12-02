const { chromium } = require('playwright-core');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');
const settings = require('../../config/settings.json');

const ENV_PATH = path.resolve(__dirname, '../../.env');
const DEFAULT_REPORT_URL = 'https://erp.esb.co.id/report/report-po-payment';

let browserInstance = null;

function reloadEnv() {
  dotenv.config({ path: ENV_PATH, override: true });
}

function getReportUrl() {
  reloadEnv();
  return (process.env.ESB_REPORT_URL || DEFAULT_REPORT_URL).trim();
}

function getCdpUrl() {
  reloadEnv();
  const url = (process.env.CDP_URL || 'http://127.0.0.1:9222').trim();
  const parsed = new URL(url);
  if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
    throw new Error('Keamanan: CDP_URL hanya boleh mengarah ke localhost / 127.0.0.1');
  }
  return url;
}

function launchChrome() {
  reloadEnv();
  const chromePath =
    process.env.CHROME_EXECUTABLE_PATH ||
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

  if (!fs.existsSync(chromePath)) {
    throw new Error(`Chrome tidak ditemukan di: ${chromePath}. Periksa CHROME_EXECUTABLE_PATH di .env`);
  }

  const profileDir = path.resolve(__dirname, '../../data/chrome-profile');
  fs.mkdirSync(profileDir, { recursive: true });

  const cdpUrl = new URL(getCdpUrl());
  const port = cdpUrl.port || '9222';
  const targetUrl = getReportUrl();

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
    port,
    profileDir,
    targetUrl
  };
}

async function evaluateSessionState(page) {
  try {
    const url = page.url();
    const title = await page.title().catch(() => '');

    if (!url || url === 'about:blank' || url.startsWith('chrome://')) {
      return {
        url,
        title,
        isEsbDomain: false,
        loggedIn: false,
        onReportPage: false,
        hasPeriodInput: false,
        sessionReady: false,
        reason: 'Tab masih kosong — silakan buka & login ke https://erp.esb.co.id/report/report-po-payment'
      };
    }

    const lowerUrl = url.toLowerCase();
    const isEsbDomain = lowerUrl.includes('erp.esb.co.id') || lowerUrl.includes('esb.co.id');
    const onReportPage = lowerUrl.includes('/report/report-po-payment');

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
      return {
        url,
        title,
        isEsbDomain: false,
        loggedIn: false,
        onReportPage: false,
        hasPeriodInput: false,
        sessionReady: false,
        reason: 'Tab aktif bukan erp.esb.co.id — silakan buka & login ESB terlebih dahulu'
      };
    }

    if (!loggedIn) {
      return {
        url,
        title,
        isEsbDomain: true,
        loggedIn: false,
        onReportPage: false,
        hasPeriodInput: false,
        sessionReady: false,
        reason: 'Belum login ESB — silakan login manual di Chrome terlebih dahulu'
      };
    }

    const periodSel = settings.selectors?.periodInput || '#popaymentreport-reportdate';
    const hasPeriodInput =
      onReportPage && (await page.locator(periodSel).count().catch(() => 0)) > 0;

    if (!onReportPage) {
      return {
        url,
        title,
        isEsbDomain: true,
        loggedIn: true,
        onReportPage: false,
        hasPeriodInput: false,
        sessionReady: false,
        reason:
          'Sudah login ESB, namun belum di halaman /report/report-po-payment. Klik "Ke Halaman Report".'
      };
    }

    return {
      url,
      title,
      isEsbDomain: true,
      loggedIn: true,
      onReportPage: true,
      hasPeriodInput,
      sessionReady: hasPeriodInput,
      reason: hasPeriodInput
        ? 'Siap! Sudah login & berada di halaman Report PO Payment'
        : 'Berada di /report/report-po-payment tetapi input periode belum terlihat'
    };
  } catch (err) {
    return {
      url: '',
      title: '',
      isEsbDomain: false,
      loggedIn: false,
      onReportPage: false,
      hasPeriodInput: false,
      sessionReady: false,
      reason: `Gagal memeriksa halaman: ${err.message}`
    };
  }
}

function pickBestPage(contexts) {
  const allPages = [];
  for (const ctx of contexts) {
    for (const p of ctx.pages()) {
      allPages.push(p);
    }
  }
  if (allPages.length === 0) return { allPages, selected: null };

  const reportPage = allPages.find((p) =>
    p.url().toLowerCase().includes('/report/report-po-payment')
  );
  if (reportPage) return { allPages, selected: reportPage };

  const esbPage = allPages.find((p) => p.url().toLowerCase().includes('erp.esb.co.id'));
  if (esbPage) return { allPages, selected: esbPage };

  const nonBlank = allPages.find(
    (p) => p.url() && p.url() !== 'about:blank' && !p.url().startsWith('chrome://')
  );
  return { allPages, selected: nonBlank || allPages[0] };
}

async function connectBrowser() {
  const cdpUrl = getCdpUrl();

  if (browserInstance && browserInstance.isConnected()) {
    return getBrowserStatus();
  }

  browserInstance = await chromium.connectOverCDP(cdpUrl, { timeout: 8000 });
  browserInstance.on('disconnected', () => {
    browserInstance = null;
  });

  return getBrowserStatus();
}

async function navigateToReportPage() {
  const page = getActivePage();
  const targetUrl = getReportUrl();
  await page.goto(targetUrl, {
    waitUntil: 'domcontentloaded',
    timeout: settings.pageTimeoutMs || 45000
  });
  await page.bringToFront().catch(() => {});
  return evaluateSessionState(page);
}

async function disconnectBrowser() {
  if (browserInstance) {
    try {
      await browserInstance.close();
    } catch (_) {}
    browserInstance = null;
  }
  return { connected: false };
}

async function getBrowserStatus() {
  const cdpUrl = getCdpUrl();
  if (!browserInstance || !browserInstance.isConnected()) {
    browserInstance = null;
    return {
      connected: false,
      cdpUrl,
      reportUrl: getReportUrl(),
      tabCount: 0,
      activeTab: null
    };
  }

  const contexts = browserInstance.contexts();
  const { allPages, selected } = pickBestPage(contexts);
  const activeTab = selected ? await evaluateSessionState(selected) : null;

  return {
    connected: true,
    cdpUrl,
    reportUrl: getReportUrl(),
    tabCount: allPages.length,
    activeTab
  };
}

function getActivePage() {
  if (!browserInstance || !browserInstance.isConnected()) {
    throw new Error('Browser belum terhubung. Klik tombol Connect terlebih dahulu.');
  }
  const { selected } = pickBestPage(browserInstance.contexts());
  if (!selected) {
    throw new Error('Tidak ada tab yang terbuka di Chrome.');
  }
  return selected;
}

module.exports = {
  connectBrowser,
  disconnectBrowser,
  getBrowserStatus,
  getActivePage,
  launchChrome,
  navigateToReportPage,
  evaluateSessionState,
  getReportUrl
};
