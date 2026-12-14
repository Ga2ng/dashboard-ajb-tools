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
 * Membuka .dropdown-report-queue (jika belum terbuka) atau klik #refresh-report-queue
 * tanpa menyentuh logo navbar ESB sama sekali.
 */
async function readReportQueue(page, { ensureOpen = true, triggerRefresh = false } = {}) {
  const isDropdownVisible = await page
    .evaluate(() => {
      const el = document.querySelector('.dropdown-report-queue');
      if (!el) return false;
      const style = window.getComputedStyle(el);
      return style.display !== 'none' && style.visibility !== 'hidden' && el.offsetHeight > 0;
    })
    .catch(() => false);

  if (ensureOpen && !isDropdownVisible) {
    const toggleLoc = page.locator('#toggle-report-queue').first();
    if ((await toggleLoc.count().catch(() => 0)) > 0) {
      await toggleLoc.click({ timeout: 5000 });
      await page.waitForTimeout(1200);
    }
  } else if (isDropdownVisible && triggerRefresh) {
    const refreshLoc = page.locator('#refresh-report-queue').first();
    if (
      (await refreshLoc.count().catch(() => 0)) > 0 &&
      (await refreshLoc.isVisible().catch(() => false))
    ) {
      await refreshLoc.click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(900);
    }
  }

  // Tunggu sebentar apabila DataTable queue sedang menampilkan "Processing..."
  for (let i = 0; i < 6; i++) {
    const isProcessing = await page
      .evaluate(() => {
        const proc = document.querySelector('#data-table-report-queue_processing');
        if (!proc) return false;
        return window.getComputedStyle(proc).display !== 'none';
      })
      .catch(() => false);
    if (!isProcessing) break;
    await page.waitForTimeout(400);
  }

  const rawQueue = await page.evaluate(() => {
    const badge = document.querySelector('#toggle-report-queue .report-queue-badge');
    const badgeCount = badge ? badge.getAttribute('data-count') || badge.innerText.trim() : '0';

    const container = document.querySelector('.dropdown-report-queue') || document;
    const rows = Array.from(container.querySelectorAll('#data-table-report-queue tbody tr'));
    const topRowText = rows[0] ? rows[0].innerText.trim().slice(0, 200) : '';

    const links = Array.from(
      container.querySelectorAll(
        'a.report-queue-download-btn, a[href*="/download/s3-report-file"]'
      )
    );

    const items = links.map((a, index) => ({
      index,
      href: a.getAttribute('href') || '',
      title: a.getAttribute('title') || '',
      rowText: (a.closest('tr, li')?.innerText || '').trim().slice(0, 200)
    }));

    return {
      badgeCount,
      topRowText,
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
        isPurchaseFlow: /purchase\s*flow\s*report/i.test(fileName)
      };
    });

  return {
    badgeCount: rawQueue.badgeCount,
    topRowText: rawQueue.topRowText,
    items: parsedItems
  };
}

/**
 * Menutup .dropdown-report-queue menggunakan tombol resmi #close-report-queue
 * (TIDAK klik koordinat body agar tidak mengenai logo /article/index!).
 */
async function closeQueueDropdownIfOpen(page) {
  await page
    .evaluate(() => {
      const dd = document.querySelector('.dropdown-report-queue');
      if (!dd) return;
      const style = window.getComputedStyle(dd);
      if (style.display !== 'none') {
        const closeBtn = document.querySelector('#close-report-queue');
        if (closeBtn) {
          closeBtn.click();
        } else if (window.jQuery) {
          window.jQuery('.dropdown-report-queue').hide();
        } else {
          dd.style.display = 'none';
        }
      }
    })
    .catch(() => {});
  await page.waitForTimeout(200);
}

/**
 * Inspeksi halaman aktif ESB & antrean Report Queue.
 */
async function inspectCurrentPage(page) {
  const session = await evaluateSessionState(page);
  const details = await page.evaluate(() => {
    const periodInput = document.querySelector('#popaymentreport-reportdate');
    const startHidden = document.querySelector('#popaymentreport-reportdate-start');
    const endHidden = document.querySelector('#popaymentreport-reportdate-end');
    const showBtn = document.querySelector('#showReport');
    const downloadBtn = document.querySelector('#downloadReport');
    const queueToggle = document.querySelector('#toggle-report-queue');

    return {
      periodInputFound: Boolean(periodInput),
      currentPeriodValue: periodInput ? periodInput.value : null,
      dateFromHidden: startHidden ? startHidden.value : null,
      dateToHidden: endHidden ? endHidden.value : null,
      showReportFound: Boolean(showBtn),
      downloadReportFound: Boolean(downloadBtn),
      queueToggleFound: Boolean(queueToggle)
    };
  });

  const queue = details.queueToggleFound
    ? await readReportQueue(page, { ensureOpen: true, triggerRefresh: true })
    : { badgeCount: '0', items: [] };
  await closeQueueDropdownIfOpen(page);

  return {
    session,
    details,
    queuePreview: {
      badgeCount: queue.badgeCount,
      topRowText: queue.topRowText,
      latestFiles: queue.items.slice(0, 5).map((i) => ({
        fileName: i.fileName,
        href: i.href
      }))
    }
  };
}

/**
 * Mengatur Report Mode ESB (#popaymentreport-reportmode) ke Detail.
 * Mode Summary TIDAK memuat nomor Release Payment, sehingga RP selalu kosong.
 */
async function setReportMode(page, mode = 'detail') {
  const ok = await page.evaluate((m) => {
    const sel = document.querySelector('#popaymentreport-reportmode');
    if (!sel) return { found: false };
    sel.value = m;
    if (window.jQuery) {
      try { window.jQuery(sel).val(m).trigger('change'); } catch (_) {}
    } else {
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
    return { found: true, value: sel.value };
  }, mode);
  if (!ok.found) {
    throw new Error('Pilihan Report Mode (#popaymentreport-reportmode) tidak ditemukan di halaman ESB.');
  }
  if (ok.value !== mode) {
    throw new Error(`Gagal mengubah Report Mode ke "${mode}" (nilai sekarang: ${ok.value}).`);
  }
  return ok.value;
}

/**
 * Mengisi #popaymentreport-reportdate beserta hidden input PoPaymentReport[dateFrom] & PoPaymentReport[dateTo]
 */
async function setReportPeriodInput(page, periodStart, periodEnd) {
  const rangeStr = formatEsbPeriodRange(periodStart, periodEnd);
  const dmyStart = toDmy(periodStart);
  const dmyEnd = toDmy(periodEnd);

  const ok = await page.evaluate(
    ({ rangeVal, startVal, endVal }) => {
      const input = document.querySelector('#popaymentreport-reportdate');
      if (!input) return false;

      const hiddenStart = document.querySelector('#popaymentreport-reportdate-start');
      const hiddenEnd = document.querySelector('#popaymentreport-reportdate-end');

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

      if (hiddenStart) {
        hiddenStart.value = startVal;
        hiddenStart.setAttribute('value', startVal);
      }
      if (hiddenEnd) {
        hiddenEnd.value = endVal;
        hiddenEnd.setAttribute('value', endVal);
      }

      if (window.jQuery) {
        try {
          if (hiddenStart) window.jQuery(hiddenStart).trigger('change');
          if (hiddenEnd) window.jQuery(hiddenEnd).trigger('change');
          window.jQuery(input).trigger('change');
        } catch (_) {}
      } else {
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }

      // Pastikan popup kalender daterangepicker tertutup rapi
      if (window.jQuery) {
        try {
          const drp = window.jQuery(input).data('daterangepicker');
          if (drp && typeof drp.hide === 'function') drp.hide();
        } catch (_) {}
      }

      return (
        input.value === rangeVal &&
        (!hiddenStart || hiddenStart.value === startVal) &&
        (!hiddenEnd || hiddenEnd.value === endVal)
      );
    },
    {
      rangeVal: rangeStr,
      startVal: dmyStart,
      endVal: dmyEnd
    }
  );

  if (!ok) {
    throw new Error('Gagal mengatur input periode #popaymentreport-reportdate di halaman ESB.');
  }

  return rangeStr;
}

function pruneOldDownloads(dirPath, keepCount = 5) {
  try {
    if (!fs.existsSync(dirPath)) return;
    const files = fs
      .readdirSync(dirPath)
      .filter((n) => /\.xlsx$/i.test(n) && !n.startsWith('~$'))
      .map((n) => {
        const fp = path.join(dirPath, n);
        const st = fs.statSync(fp);
        return { n, fp, mtimeMs: st.mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);

    for (let i = keepCount; i < files.length; i++) {
      try {
        fs.unlinkSync(files[i].fp);
      } catch (_) {}
    }
  } catch (_) {}
}

/**
 * Mengunduh file .xlsx dari link /download/s3-report-file menggunakan sesi login Chrome
 * tanpa membuka Excel.
 */
async function downloadExcelFromQueueItem(page, queueItem, profile = 'outlet') {
  const isCentral = String(profile || '').toLowerCase() === 'central';
  const downloadsDir = path.resolve(
    __dirname,
    isCentral ? '../../data/downloads-central' : '../../data/downloads'
  );
  fs.mkdirSync(downloadsDir, { recursive: true });

  const fullUrl = new URL(queueItem.href, 'https://erp.esb.co.id').toString();
  const safeName = queueItem.fileName.replace(/[<>:"/\\|?*]+/g, '_');
  const destPath = path.join(downloadsDir, safeName);

  // Metode 1: Ambil langsung via authenticated Playwright APIRequestContext
  try {
    const response = await page.context().request.get(fullUrl, {
      timeout: 45000,
      maxRedirects: 5
    });
    if (response.ok()) {
      const body = await response.body();
      if (body && body.length > 100 && body[0] === 0x50 && body[1] === 0x4b) {
        fs.writeFileSync(destPath, body);
        pruneOldDownloads(downloadsDir, 5);
        return { buffer: body, savedPath: destPath, fileName: safeName };
      }
    }
  } catch (_) {}

  // Metode 2 (Fallback): Klik langsung a.report-queue-download-btn pada baris terbaru
  const beforeDownloadTime = Date.now();
  const downloadPromise = page.waitForEvent('download', { timeout: 25000 }).catch(() => null);

  await readReportQueue(page, { ensureOpen: true, triggerRefresh: false });
  const linkLoc = page
    .locator(`.dropdown-report-queue a.report-queue-download-btn[href="${queueItem.href}"]`)
    .first();
  if ((await linkLoc.count().catch(() => 0)) > 0) {
    await linkLoc.click({ timeout: 8000 }).catch(() => {});
  } else {
    await page
      .locator('.dropdown-report-queue a.report-queue-download-btn')
      .first()
      .click({ timeout: 8000 });
  }

  const downloadObj = await downloadPromise;
  if (downloadObj) {
    await downloadObj.saveAs(destPath);
    const buffer = fs.readFileSync(destPath);
    pruneOldDownloads(downloadsDir, 5);
    await closeQueueDropdownIfOpen(page);
    return { buffer, savedPath: destPath, fileName: safeName };
  }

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
        pruneOldDownloads(downloadsDir, 5);
        await closeQueueDropdownIfOpen(page);
        return { buffer, savedPath: destPath, fileName: found.n };
      }
    }
  }

  await closeQueueDropdownIfOpen(page);
  throw new Error('Gagal mengunduh file Excel dari Report Queue ESB.');
}

/**
 * Alur Utama Automation Sekali Tekan (Tanpa Refresh Keluar Halaman):
 * 1. Pastikan sudah login & berada di https://erp.esb.co.id/report/report-po-payment
 * 2. Catat daftar file antrean saat ini (buka #toggle-report-queue -> tutup via #close-report-queue)
 * 3. Isi periode #popaymentreport-reportdate (+ dateFrom & dateTo)
 * 4. Klik #downloadReport (AJAX resmi ESB ke ?downloadReport=true -> otomatis buka queue!)
 * 5. Pantau #data-table-report-queue hingga muncul Purchase Flow Report_*.xlsx terbaru
 * 6. Download otomatis & konversi langsung dari memori ke JSON terstruktur
 */
async function scrapeGoodsReceipts(
  page,
  { periodStart, periodEnd, shouldStop, onProgress, profile = 'outlet' }
) {
  const reportUrl = getReportUrl(profile);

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
      message: `Membuka halaman report: ${reportUrl}...`
    });
    await page.goto(reportUrl, {
      waitUntil: 'domcontentloaded',
      timeout: settings.pageTimeoutMs || 45000
    });
    await page.waitForSelector('#popaymentreport-reportdate', { timeout: 15000 }).catch(() => {});
    session = await evaluateSessionState(page);
  }

  if (!session.loggedIn || !session.onReportPage || !session.hasPeriodInput) {
    throw new Error(
      session.reason ||
        'Halaman https://erp.esb.co.id/report/report-po-payment belum siap.'
    );
  }

  // 1. Catat baseline antrean sebelum klik Download Report
  onProgress?.({
    stage: 'queue-snapshot',
    percent: 22,
    message: 'Mencatat daftar file terakhir di Reporting Queue List...'
  });
  const beforeQueue = await readReportQueue(page, { ensureOpen: true, triggerRefresh: true });
  const beforeHrefs = new Set(beforeQueue.items.map((i) => i.href));
  let maxBeforeSeq = 0n;
  for (const it of beforeQueue.items) {
    if (!it.isPurchaseFlow) continue;
    const seq = BigInt(it.seqStr || '0');
    if (seq > maxBeforeSeq) maxBeforeSeq = seq;
  }
  await closeQueueDropdownIfOpen(page);

  if (shouldStop?.()) throw new Error('Proses dihentikan oleh pengguna.');

  // 2. Isi periode DD-MM-YYYY - DD-MM-YYYY beserta hidden dateFrom & dateTo
  const formattedRange = formatEsbPeriodRange(periodStart, periodEnd);
  onProgress?.({
    stage: 'filtering',
    percent: 35,
    message: `Mengisi periode: ${formattedRange}...`
  });
  await setReportPeriodInput(page, periodStart, periodEnd);

  onProgress?.({
    stage: 'filtering',
    percent: 40,
    message: 'Mengatur Report Mode = Detail (agar nomor PI, PP & Release Payment ikut terbaca)...'
  });
  await setReportMode(page, 'detail');

  if (shouldStop?.()) throw new Error('Proses dihentikan oleh pengguna.');

  // 3. Klik tombol #downloadReport (mengirim AJAX ke /report/report-po-payment?downloadReport=true tanpa pindah halaman)
  const downloadBtn = page.locator('#downloadReport').first();
  if ((await downloadBtn.count().catch(() => 0)) === 0) {
    throw new Error('Tombol #downloadReport tidak ditemukan di halaman Report PO Payment.');
  }

  onProgress?.({
    stage: 'requesting-report',
    percent: 48,
    message: 'Menekan tombol Download Report (mengirim ke Reporting Queue)...'
  });

  const ajaxResponsePromise = page
    .waitForResponse(
      (res) =>
        res.url().includes('/report/report-po-payment') &&
        res.url().includes('downloadReport=true'),
      { timeout: 20000 }
    )
    .catch(() => null);

  await downloadBtn.click({ timeout: 10000 });

  const ajaxRes = await ajaxResponsePromise;
  if (ajaxRes) {
    const resJson = await ajaxRes.json().catch(() => null);
    if (resJson && resJson.success === false) {
      throw new Error(`ESB menolak request report: ${resJson.message || 'Unknown error'}`);
    }
  }

  // Beri jeda sebentar karena script ESB otomatis memanggil $('#toggle-report-queue').click() saat success
  await page.waitForTimeout(1500);

  // 4. Pantau #data-table-report-queue sampai file Purchase Flow Report_*.xlsx terbaru siap diunduh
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
    const pct = Math.min(80, 52 + Math.floor(elapsedSec / 2));
    onProgress?.({
      stage: 'waiting-queue',
      percent: pct,
      message: `Menunggu generate Excel selesai di Reporting Queue (${elapsedSec} dtk)...`
    });

    const currentQueue = await readReportQueue(page, {
      ensureOpen: true,
      triggerRefresh: elapsedSec > 2
    });

    const newItems = currentQueue.items.filter((item) => {
      if (!item.isPurchaseFlow) return false;
      const seq = BigInt(item.seqStr || '0');
      if (seq > 0n && maxBeforeSeq > 0n) {
        return seq > maxBeforeSeq;
      }
      return !beforeHrefs.has(item.href);
    });

    if (newItems.length > 0) {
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

    await page.waitForTimeout(pollInterval);
  }

  await closeQueueDropdownIfOpen(page);

  if (!targetQueueItem) {
    throw new Error(
      'Batas waktu habis (120 detik) menunggu file Excel baru selesai digenerate di Reporting Queue ESB.'
    );
  }

  // 5. Unduh file Excel terbaru & langsung konversi di memori tanpa membuka Excel
  onProgress?.({
    stage: 'downloading',
    percent: 86,
    message: `Mengunduh ${targetQueueItem.fileName}...`
  });

  const downloaded = await downloadExcelFromQueueItem(page, targetQueueItem, profile);

  onProgress?.({
    stage: 'converting',
    percent: 91,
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
