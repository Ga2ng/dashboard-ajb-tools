const fs = require('fs');
const path = require('path');
const os = require('os');
const settings = require('../../config/settings.json');
const { evaluateSessionState, getReportUrl } = require('../browser/connect');
const { parsePurchaseFlowExcel } = require('../services/excel-parser');

function toDmy(ymd) {
  const m = String(ymd || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) throw new Error(`Format tanggal tidak valid: ${ymd} (harus YYYY-MM-DD)`);
  return `${m[3]}-${m[2]}-${m[1]}`;
}

function formatEsbPeriodRange(periodStart, periodEnd) {
  return `${toDmy(periodStart)} - ${toDmy(periodEnd)}`;
}

function extractFileNameFromHref(href) {
  try {
    const u = new URL(href, 'https://erp.esb.co.id');
    const fileUrl = u.searchParams.get('fileUrl') || '';
    if (fileUrl) {
      const decoded = decodeURIComponent(fileUrl);
      return decoded.split('/').pop() || 'Purchase Flow Report.xlsx';
    }
    return decodeURIComponent(u.pathname.split('/').pop() || 'Purchase Flow Report.xlsx');
  } catch (_) {
    return 'Purchase Flow Report.xlsx';
  }
}

function extractJobSequence(fileName) {
  const m = String(fileName || '').match(/_(\d{8,})\.xlsx$/i);
  return m ? BigInt(m[1]) : 0n;
}

/**
 * Membuka/me-refresh dropdown #toggle-report-queue di navbar ESB dan membaca daftar file antrean.
 */
async function readReportQueue(page, refreshDropdown = true) {
  const toggleSel = settings.selectors?.queueToggle || '#toggle-report-queue';
  const toggleLoc = page.locator(toggleSel).first();

  if (refreshDropdown && (await toggleLoc.count().catch(() => 0)) > 0) {
    // Klik tutup-buka agar AJAX reporting queue ESB me-refresh daftar terbaru
    const expanded = await toggleLoc.getAttribute('aria-expanded').catch(() => 'false');
    if (expanded === 'true') {
      await toggleLoc.click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(350);
    }
    await toggleLoc.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(1000);
  }

  const rawQueue = await page.evaluate(() => {
    const toggle = document.querySelector('#toggle-report-queue');
    const badge = toggle ? toggle.querySelector('.report-queue-badge') : null;
    const badgeCount = badge ? badge.getAttribute('data-count') || badge.innerText.trim() : '0';

    const container =
      (toggle && toggle.closest('.dropdown, li')) || document;

    const links = Array.from(
      container.querySelectorAll('a.report-queue-download-btn, a[href*="/download/s3-report-file"]')
    );

    const items = links.map((a, index) => ({
      index,
      href: a.getAttribute('href') || '',
      title: a.getAttribute('title') || '',
      rowText: (a.closest('li, tr, .queue-item, div')?.innerText || '').trim().slice(0, 200)
    }));

    const menuText = (
      container.querySelector('.dropdown-menu')?.innerText || ''
    ).trim();

    return {
      badgeCount,
      menuText: menuText.slice(0, 500),
      items
    };
  });

  const parsedItems = rawQueue.items
    .filter((it) => it.href)
    .map((it) => {
      const fileName = extractFileNameFromHref(it.href);
      const seq = extractJobSequence(fileName);
      return {
        ...it,
        fileName,
        seqStr: seq.toString(),
        isPurchaseFlow: /purchase\s*flow\s*report/i.test(fileName) || /\.xlsx$/i.test(fileName)
      };
    });

  return {
    badgeCount: rawQueue.badgeCount,
    menuText: rawQueue.menuText,
    items: parsedItems
  };
}

async function closeQueueDropdownIfOpen(page) {
  const toggleSel = settings.selectors?.queueToggle || '#toggle-report-queue';
  const toggleLoc = page.locator(toggleSel).first();
  if ((await toggleLoc.count().catch(() => 0)) > 0) {
    const expanded = await toggleLoc.getAttribute('aria-expanded').catch(() => 'false');
    if (expanded === 'true') {
      await page.locator('body').click({ position: { x: 10, y: 10 } }).catch(() => {});
      await page.waitForTimeout(250);
    }
  }
}

/**
 * Inspeksi halaman aktif ESB untuk memastikan input periode, tombol Show Report / Export,
 * dan Report Queue terbaca dengan benar.
 */
async function inspectCurrentPage(page) {
  const session = await evaluateSessionState(page);
  const details = await page.evaluate(() => {
    const periodInput = document.querySelector('#popaymentreport-reportdate');
    const showBtn = document.querySelector('#showReport');
    const queueToggle = document.querySelector('#toggle-report-queue');

    const buttons = Array.from(
      document.querySelectorAll('form button, form a.btn, .box button, .box a.btn, .content button, .content a.btn')
    )
      .slice(0, 25)
      .map((el) => ({
        tag: el.tagName.toLowerCase(),
        id: el.id || '',
        name: el.getAttribute('name') || '',
        className: el.className || '',
        text: el.innerText.trim()
      }));

    return {
      periodInputFound: Boolean(periodInput),
      currentPeriodValue: periodInput ? periodInput.value : null,
      showReportFound: Boolean(showBtn),
      queueToggleFound: Boolean(queueToggle),
      buttons
    };
  });

  const queue = details.queueToggleFound
    ? await readReportQueue(page, true)
    : { badgeCount: '0', items: [] };
  await closeQueueDropdownIfOpen(page);

  return {
    session,
    details,
    queuePreview: {
      badgeCount: queue.badgeCount,
      latestFiles: queue.items.slice(0, 5).map((i) => ({
        fileName: i.fileName,
        href: i.href
      }))
    }
  };
}

/**
 * Mengisi input periode Krajee DateRangePicker (#popaymentreport-reportdate)
 */
async function setReportPeriodInput(page, periodStart, periodEnd) {
  const rangeStr = formatEsbPeriodRange(periodStart, periodEnd);
  const dmyStart = toDmy(periodStart);
  const dmyEnd = toDmy(periodEnd);

  const ok = await page.evaluate(
    ({ rangeVal, startVal, endVal, startYmd, endYmd }) => {
      const input = document.querySelector('#popaymentreport-reportdate');
      if (!input) return false;

      // Update jQuery Krajee daterangepicker jika aktif
      if (window.jQuery) {
        try {
          const $el = window.jQuery(input);
          const drp = $el.data('daterangepicker');
          if (drp) {
            if (typeof drp.setStartDate === 'function') drp.setStartDate(startVal);
            if (typeof drp.setEndDate === 'function') drp.setEndDate(endVal);
          }
        } catch (_) {}
      }

      input.value = rangeVal;
      input.setAttribute('value', rangeVal);

      // Cek apabila ada hidden start/end bawaan Krajee di dalam parent container
      const container = input.closest('.drp-container, .form-group, form') || document;
      const hiddenStart = container.querySelector(
        "input[id*='reportdate-start'], input[name*='reportDate-start']"
      );
      const hiddenEnd = container.querySelector(
        "input[id*='reportdate-end'], input[name*='reportDate-end']"
      );
      if (hiddenStart) hiddenStart.value = hiddenStart.value.includes('-') && hiddenStart.value.indexOf('-') === 4 ? startYmd : startVal;
      if (hiddenEnd) hiddenEnd.value = hiddenEnd.value.includes('-') && hiddenEnd.value.indexOf('-') === 4 ? endYmd : endVal;

      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      input.dispatchEvent(new Event('blur', { bubbles: true }));

      if (window.jQuery) {
        try {
          window.jQuery(input).trigger('change');
        } catch (_) {}
      }
      return input.value === rangeVal;
    },
    {
      rangeVal: rangeStr,
      startVal: dmyStart,
      endVal: dmyEnd,
      startYmd: periodStart,
      endYmd: periodEnd
    }
  );

  if (!ok) {
    throw new Error(
      'Gagal mengatur input #popaymentreport-reportdate di halaman ESB.'
    );
  }

  // Tutup popup kalender daterangepicker jika terbuka
  await page.keyboard.press('Escape').catch(() => {});
  return rangeStr;
}

/**
 * Mencari dan menekan tombol Export / Download Excel pada halaman report ESB jika tersedia.
 */
async function triggerExportIfAvailable(page) {
  const candidates = settings.selectors?.exportButtons || [];

  for (const sel of candidates) {
    const loc = page.locator(sel).first();
    const count = await loc.count().catch(() => 0);
    if (count === 0) continue;

    const visible = await loc.isVisible().catch(() => false);
    const enabled = await loc.isEnabled().catch(() => false);
    if (!visible || !enabled) continue;

    const btnText = (await loc.innerText().catch(() => sel)).trim();
    await loc.click({ timeout: 8000 });
    await page.waitForTimeout(800);

    // Jika tombol Export membuka dropdown menu (misal pilih Excel / XLSX)
    const excelSubItem = page
      .locator(
        ".dropdown-menu:visible a:has-text('Excel'), .dropdown-menu:visible a:has-text('XLSX'), .dropdown-menu:visible button:has-text('Excel')"
      )
      .first();
    if ((await excelSubItem.count().catch(() => 0)) > 0) {
      await excelSubItem.click({ timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(600);
    }

    // Jika muncul konfirmasi modal/SweetAlert dari ESB ("OK" / "Yes")
    const confirmModalBtn = page
      .locator(
        "button.swal2-confirm:visible, .sweet-alert button.confirm:visible, .modal.in .modal-footer button.btn-primary:visible"
      )
      .first();
    if ((await confirmModalBtn.count().catch(() => 0)) > 0) {
      await confirmModalBtn.click({ timeout: 3000 }).catch(() => {});
    }

    return { clicked: true, selector: sel, label: btnText };
  }

  return { clicked: false };
}

/**
 * Mengunduh file .xlsx dari link /download/s3-report-file menggunakan sesi login Chrome
 * tanpa membuka aplikasi Excel.
 */
async function downloadExcelFromQueueItem(page, queueItem) {
  const downloadsDir = path.resolve(__dirname, '../../data/downloads');
  fs.mkdirSync(downloadsDir, { recursive: true });

  const fullUrl = new URL(queueItem.href, 'https://erp.esb.co.id').toString();
  const safeName = queueItem.fileName.replace(/[<>:"/\\|?*]+/g, '_');
  const destPath = path.join(downloadsDir, safeName);

  // Metode 1: Ambil langsung via authenticated Playwright APIRequestContext (cepat & tanpa dialog Save As)
  try {
    const response = await page.context().request.get(fullUrl, {
      timeout: 45000,
      maxRedirects: 5
    });
    if (response.ok()) {
      const body = await response.body();
      // Validasi magic bytes ZIP/XLSX (0x50 0x4B = "PK")
      if (body && body.length > 100 && body[0] === 0x50 && body[1] === 0x4b) {
        fs.writeFileSync(destPath, body);
        return { buffer: body, savedPath: destPath, fileName: safeName };
      }
    }
  } catch (_) {
    // Lanjut ke fallback klik download browser
  }

  // Metode 2 (Fallback): Klik elemen a.report-queue-download-btn dan tangkap event download / folder Downloads
  const beforeDownloadTime = Date.now();
  const downloadPromise = page.waitForEvent('download', { timeout: 25000 }).catch(() => null);

  await readReportQueue(page, true);
  const linkLoc = page
    .locator(`a.report-queue-download-btn[href="${queueItem.href}"]`)
    .first();
  if ((await linkLoc.count().catch(() => 0)) > 0) {
    await linkLoc.click({ timeout: 8000 }).catch(() => {});
  } else {
    await page.locator('a.report-queue-download-btn').first().click({ timeout: 8000 });
  }

  const downloadObj = await downloadPromise;
  if (downloadObj) {
    await downloadObj.saveAs(destPath);
    const buffer = fs.readFileSync(destPath);
    await closeQueueDropdownIfOpen(page);
    return { buffer, savedPath: destPath, fileName: safeName };
  }

  // Cek di folder Downloads Windows jika Chrome langsung menyimpan otomatis
  const userDownloads = path.join(os.homedir(), 'Downloads');
  for (let wait = 0; wait < 15; wait++) {
    await page.waitForTimeout(1000);
    if (fs.existsSync(userDownloads)) {
      const found = fs
        .readdirSync(userDownloads)
        .filter((n) => /\.xlsx$/i.test(n) && !n.startsWith('~$'))
        .map((n) => {
          const fp = path.join(userDownloads, n);
          const st = fs.statSync(fp);
          return { n, fp, mtimeMs: st.mtimeMs };
        })
        .filter((f) => f.mtimeMs >= beforeDownloadTime - 2000)
        .sort((a, b) => b.mtimeMs - a.mtimeMs)[0];

      if (found) {
        const buffer = fs.readFileSync(found.fp);
        fs.writeFileSync(destPath, buffer);
        await closeQueueDropdownIfOpen(page);
        return { buffer, savedPath: destPath, fileName: found.n };
      }
    }
  }

  await closeQueueDropdownIfOpen(page);
  throw new Error('Gagal mengunduh file Excel dari antrean Report Queue ESB.');
}

/**
 * Alur Utama Automation:
 * 1. Pastikan sudah login & di halaman https://erp.esb.co.id/report/report-po-payment
 * 2. Catat baseline Report Queue saat ini
 * 3. Isi periode (#popaymentreport-reportdate) -> Klik #showReport -> Trigger Export/Queue
 * 4. Tunggu file terbaru muncul di #toggle-report-queue
 * 5. Download otomatis & konversi langsung dari Excel ke JSON terstruktur
 */
async function scrapeGoodsReceipts(page, { periodStart, periodEnd, shouldStop, onProgress }) {
  const reportUrl = getReportUrl();

  onProgress?.({
    stage: 'checking',
    percent: 10,
    message: 'Memeriksa sesi login & halaman Report PO Payment ESB...'
  });

  let session = await evaluateSessionState(page);
  if (!session.isEsbDomain || !session.loggedIn) {
    throw new Error(
      session.reason ||
        'Wajib sudah login di https://erp.esb.co.id terlebih dahulu sebelum menjalankan script.'
    );
  }

  if (!session.onReportPage) {
    onProgress?.({
      stage: 'navigating',
      percent: 15,
      message: `Membuka halaman wajib: ${reportUrl}...`
    });
    await page.goto(reportUrl, {
      waitUntil: 'domcontentloaded',
      timeout: settings.pageTimeoutMs || 45000
    });
    session = await evaluateSessionState(page);
  }

  if (!session.loggedIn || !session.onReportPage || !session.hasPeriodInput) {
    throw new Error(
      session.reason ||
        'Halaman https://erp.esb.co.id/report/report-po-payment belum siap. Pastikan sudah login dan berada di halaman tersebut.'
    );
  }

  // Baseline antrean sebelum request report baru
  onProgress?.({
    stage: 'queue-snapshot',
    percent: 22,
    message: 'Membaca daftar antrean Report Queue saat ini...'
  });
  const beforeQueue = await readReportQueue(page, true);
  const beforeHrefs = new Set(beforeQueue.items.map((i) => i.href));
  let maxBeforeSeq = 0n;
  for (const it of beforeQueue.items) {
    const seq = BigInt(it.seqStr || '0');
    if (seq > maxBeforeSeq) maxBeforeSeq = seq;
  }
  await closeQueueDropdownIfOpen(page);

  if (shouldStop?.()) throw new Error('Proses dihentikan oleh pengguna.');

  // Set periode DD-MM-YYYY - DD-MM-YYYY
  const formattedRange = formatEsbPeriodRange(periodStart, periodEnd);
  onProgress?.({
    stage: 'filtering',
    percent: 32,
    message: `Mengatur periode report: ${formattedRange}...`
  });
  await setReportPeriodInput(page, periodStart, periodEnd);

  if (shouldStop?.()) throw new Error('Proses dihentikan oleh pengguna.');

  // Klik Show Report (#showReport)
  const showSel = settings.selectors?.showReportButton || '#showReport';
  const showBtn = page.locator(showSel).first();
  if ((await showBtn.count().catch(() => 0)) === 0) {
    throw new Error('Tombol #showReport tidak ditemukan di halaman ESB.');
  }

  onProgress?.({
    stage: 'submitting',
    percent: 45,
    message: 'Menekan tombol Show Report...'
  });

  await Promise.all([
    page.waitForLoadState('domcontentloaded', { timeout: 30000 }).catch(() => {}),
    showBtn.click({ timeout: 15000 })
  ]);
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(1000);

  if (shouldStop?.()) throw new Error('Proses dihentikan oleh pengguna.');

  // Trigger tombol Export / Download Report agar masuk ke Report Queue (jika ada tombol terpisah dari Show Report)
  onProgress?.({
    stage: 'exporting',
    percent: 55,
    message: 'Memicu Export Excel ke Report Queue...'
  });
  await triggerExportIfAvailable(page);

  // Polling #toggle-report-queue sampai file Excel terbaru selesai digenerate
  const pollInterval = settings.queuePollIntervalMs || 3000;
  const maxWaitMs = settings.queueTimeoutMs || 120000;
  const startWait = Date.now();
  let targetQueueItem = null;

  while (Date.now() - startWait < maxWaitMs) {
    if (shouldStop?.()) {
      await closeQueueDropdownIfOpen(page);
      throw new Error('Proses dihentikan oleh pengguna.');
    }

    const elapsedSec = Math.round((Date.now() - startWait) / 1000);
    const pct = Math.min(78, 58 + Math.floor(elapsedSec / 3));
    onProgress?.({
      stage: 'waiting-queue',
      percent: pct,
      message: `Menunggu file Excel terbaru siap di Report Queue (${elapsedSec} dtk)...`
    });

    const currentQueue = await readReportQueue(page, true);
    const newItems = currentQueue.items.filter((item) => {
      if (!item.isPurchaseFlow) return false;
      const seq = BigInt(item.seqStr || '0');
      if (seq > 0n && maxBeforeSeq > 0n) {
        return seq > maxBeforeSeq;
      }
      return !beforeHrefs.has(item.href);
    });

    if (newItems.length > 0) {
      // Urutkan berdasarkan nomor urut/timestamp terbesar (paling baru)
      newItems.sort((a, b) => {
        const sa = BigInt(a.seqStr || '0');
        const sb = BigInt(b.seqStr || '0');
        if (sb > sa) return 1;
        if (sb < sa) return -1;
        return a.index - b.index;
      });
      targetQueueItem = newItems[0];
      break;
    }

    await closeQueueDropdownIfOpen(page);
    await page.waitForTimeout(pollInterval);
  }

  await closeQueueDropdownIfOpen(page);

  if (!targetQueueItem) {
    throw new Error(
      'Batas waktu habis menunggu file Excel baru di Report Queue (#toggle-report-queue). Gunakan tombol "Inspeksi Halaman" untuk mengecek tombol Export pada halaman ESB Anda.'
    );
  }

  onProgress?.({
    stage: 'downloading',
    percent: 84,
    message: `Mengunduh ${targetQueueItem.fileName}...`
  });

  const downloaded = await downloadExcelFromQueueItem(page, targetQueueItem);

  onProgress?.({
    stage: 'converting',
    percent: 90,
    message: `Mengonversi otomatis file Excel (${downloaded.fileName})...`
  });

  const parsed = parsePurchaseFlowExcel(downloaded.buffer, downloaded.fileName);

  return {
    fileName: downloaded.fileName,
    savedPath: downloaded.savedPath,
    ...parsed
  };
}

module.exports = {
  inspectCurrentPage,
  scrapeGoodsReceipts,
  formatEsbPeriodRange,
  readReportQueue
};
