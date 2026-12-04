const fs = require('fs');
const path = require('path');
const os = require('os');
const settings = require('../../config/settings.json');
const { evaluateSessionState, getStockOpnameUrl } = require('../browser/connect');
const { KNOWN_16_OUTLETS } = require('../services/excel-parser');
const {
  parseSingleStockOpnameExcel,
  buildMergedStockOpnameOutputs
} = require('../services/so-merger');

function toDmy(ymd) {
  const m = String(ymd || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) throw new Error(`Format tanggal tidak valid: ${ymd} (harus YYYY-MM-DD)`);
  return `${m[3]}-${m[2]}-${m[1]}`;
}

function generateSoRunId() {
  const now = new Date();
  const ymd = now.toISOString().slice(0, 10).replace(/-/g, '');
  const hms = now.toTimeString().slice(0, 8).replace(/:/g, '');
  return `SO-${ymd}-${hms}`;
}

/**
 * Membaca daftar opsi Branch langsung dari halaman https://erp.esb.co.id/stock-opname
 * jika tersedia, digabung dengan daftar 16 outlet standar.
 */
async function scanBranchesOnStockOpnamePage(page) {
  const session = await evaluateSessionState(page);
  if (!session.loggedIn) {
    throw new Error('Silakan login ESB di Chrome terlebih dahulu.');
  }
  if (!session.onStockOpnamePage) {
    await page.goto(getStockOpnameUrl(), {
      waitUntil: 'domcontentloaded',
      timeout: 35000
    });
  }

  const pageBranches = await page
    .evaluate(() => {
      const selects = Array.from(
        document.querySelectorAll("select[id*='branch' i], select[name*='branch' i]")
      );
      const list = [];
      for (const sel of selects) {
        for (const opt of Array.from(sel.options)) {
          const text = opt.text.trim();
          const val = opt.value;
          if (
            text &&
            val !== '' &&
            !/^-\s*all|^select|^pilih|^semua/i.test(text)
          ) {
            list.push(text);
          }
        }
      }
      return list;
    })
    .catch(() => []);

  const combined = new Set([...KNOWN_16_OUTLETS, ...pageBranches]);
  return Array.from(combined).sort((a, b) => a.localeCompare(b));
}

/**
 * Mengatur filter tanggal #trstockopnameheadform-stockopnamedate (misal "30-11-2026 - 30-11-2026")
 * dan filter Branch pada halaman /stock-opname, lalu memicu pencarian tabel.
 */
async function applyStockOpnameFilters(page, { opnameDate, branch }) {
  const dmy = toDmy(opnameDate);
  const rangeStr = `${dmy} - ${dmy}`;

  const appliedInfo = await page.evaluate(
    ({ rangeVal, singleDmy, ymdVal, targetBranch }) => {
      const dateInput = document.querySelector('#trstockopnameheadform-stockopnamedate');
      if (!dateInput) {
        return { ok: false, error: 'Input #trstockopnameheadform-stockopnamedate tidak ditemukan.' };
      }

      // 1. Set Krajee daterangepicker
      if (window.jQuery) {
        try {
          const $el = window.jQuery(dateInput);
          const drp = $el.data('daterangepicker');
          if (drp) {
            if (typeof drp.setStartDate === 'function') drp.setStartDate(singleDmy);
            if (typeof drp.setEndDate === 'function') drp.setEndDate(singleDmy);
            if (typeof drp.hide === 'function') drp.hide();
          }
        } catch (_) {}
      }

      dateInput.value = rangeVal;
      dateInput.setAttribute('value', rangeVal);

      // Update hidden start / end inputs jika ada
      const container = dateInput.closest('.drp-container, td, .form-group, form') || document;
      const hiddenStart = container.querySelector(
        "input[id*='stockopnamedate-start' i], input[name*='dateFrom' i], input[name*='start' i]"
      );
      const hiddenEnd = container.querySelector(
        "input[id*='stockopnamedate-end' i], input[name*='dateTo' i], input[name*='end' i]"
      );
      if (hiddenStart) {
        const useYmd = hiddenStart.value && /^\d{4}-/.test(hiddenStart.value);
        hiddenStart.value = useYmd ? ymdVal : singleDmy;
      }
      if (hiddenEnd) {
        const useYmd = hiddenEnd.value && /^\d{4}-/.test(hiddenEnd.value);
        hiddenEnd.value = useYmd ? ymdVal : singleDmy;
      }

      // 2. Set Branch filter (mendukung <select>/Select2 maupun <input> text di baris filter)
      let branchMatched = 'ALL';
      const branchSelect = document.querySelector(
        "select[id*='branch' i], select[name*='branch' i]"
      );
      const branchInput = document.querySelector(
        "tr.filters input[name*='branch' i], input[id*='branchname' i]"
      );

      if (branchSelect) {
        if (!targetBranch || targetBranch === 'ALL') {
          branchSelect.value = '';
          branchMatched = 'ALL';
        } else {
          const targetLower = targetBranch.trim().toLowerCase();
          const opts = Array.from(branchSelect.options);
          const exact =
            opts.find((o) => o.text.trim().toLowerCase() === targetLower) ||
            opts.find((o) => o.value.trim().toLowerCase() === targetLower) ||
            opts.find((o) => o.text.trim().toLowerCase().includes(targetLower));

          if (!exact) {
            return {
              ok: false,
              error: `Branch "${targetBranch}" tidak ditemukan pada dropdown halaman Stock Opname ESB.`
            };
          }
          branchSelect.value = exact.value;
          branchMatched = exact.text.trim();
        }

        if (window.jQuery) {
          try {
            window.jQuery(branchSelect).trigger('change');
          } catch (_) {}
        } else {
          branchSelect.dispatchEvent(new Event('change', { bubbles: true }));
        }
      } else if (branchInput) {
        branchInput.value = !targetBranch || targetBranch === 'ALL' ? '' : targetBranch;
        branchInput.dispatchEvent(new Event('input', { bubbles: true }));
        branchInput.dispatchEvent(new Event('change', { bubbles: true }));
        branchMatched = branchInput.value || 'ALL';
      }

      // Trigger change pada dateInput
      if (window.jQuery) {
        try {
          window.jQuery(dateInput).trigger('change');
        } catch (_) {}
      } else {
        dateInput.dispatchEvent(new Event('input', { bubbles: true }));
        dateInput.dispatchEvent(new Event('change', { bubbles: true }));
      }

      // Cek apakah ada form submit button khusus atau menggunakan Yii2 GridView auto-filter
      const searchBtn = document.querySelector(
        "form button[type='submit']#btnSearch, form button[type='submit']#showReport, form button[type='submit']:not(.kv-export-full-form)"
      );
      let triggerMode = 'gridview';
      if (searchBtn && searchBtn.offsetParent !== null) {
        searchBtn.click();
        triggerMode = 'submit-button';
      } else if (window.jQuery) {
        try {
          const $grid = window.jQuery('.grid-view');
          if ($grid.length && typeof $grid.yiiGridView === 'function') {
            $grid.yiiGridView('applyFilter');
            triggerMode = 'yiiGridView-applyFilter';
          }
        } catch (_) {}
      }

      return { ok: true, rangeVal, branchMatched, triggerMode };
    },
    {
      rangeVal: rangeStr,
      singleDmy: dmy,
      ymdVal: opnameDate,
      targetBranch: branch || 'ALL'
    }
  );

  if (!appliedInfo.ok) {
    throw new Error(appliedInfo.error || 'Gagal menerapkan filter Stock Opname.');
  }

  // Jika bukan submit button & yiiGridView belum me-reload otomatis, kirim Enter pada input tanggal
  if (appliedInfo.triggerMode === 'gridview') {
    await page
      .locator('#trstockopnameheadform-stockopnamedate')
      .press('Enter')
      .catch(() => {});
  }

  await page.waitForLoadState('domcontentloaded', { timeout: 25000 }).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await waitForGridReady(page);

  return appliedInfo;
}

async function waitForGridReady(page) {
  for (let i = 0; i < 20; i++) {
    const busy = await page
      .evaluate(() => {
        const loading = document.querySelector(
          '.grid-view-loading, .kv-grid-loading, .pjax-loading, .blockUI'
        );
        if (!loading) return false;
        const st = window.getComputedStyle(loading);
        return st.display !== 'none' && st.visibility !== 'hidden';
      })
      .catch(() => false);
    if (!busy) break;
    await page.waitForTimeout(400);
  }
  await page.waitForTimeout(700);
}

/**
 * Membaca seluruh link detail Stock Opname (/stock-opname/view?id=SP...) lintas semua halaman pagination.
 * Setelah selesai scan, halaman dikembalikan atau biarkan tetap terfilter tanpa mereset filter.
 */
async function collectAllStockOpnameLinks(page, { shouldStop, onProgress }) {
  const foundMap = new Map();
  let pageNum = 1;
  let prevPageSignature = '';

  while (true) {
    if (shouldStop?.()) throw new Error('Proses dihentikan oleh pengguna.');

    onProgress?.({
      stage: 'scanning-list',
      percent: Math.min(24, 12 + pageNum * 2),
      message: `Memindai daftar Stock Opname halaman ${pageNum} (${foundMap.size} dokumen ditemukan)...`
    });

    const pageItems = await page.evaluate(() => {
      const anchors = Array.from(
        document.querySelectorAll(
          "a.open-modal-btn[href*='/stock-opname/view'], a[data-action='view'][href*='/stock-opname/view'], a[href*='/stock-opname/view?id=']"
        )
      );

      return anchors.map((a) => {
        const href = a.getAttribute('href') || '';
        let opnameId = '';
        try {
          const u = new URL(href, location.origin);
          opnameId = u.searchParams.get('id') || '';
        } catch (_) {}

        const tr = a.closest('tr');
        const cells = tr
          ? Array.from(tr.querySelectorAll('td')).map((td) => td.innerText.trim())
          : [];

        return {
          opnameId,
          href,
          cells
        };
      });
    });

    const validItems = pageItems.filter((it) => it.opnameId && it.href);
    const sig = validItems.map((it) => it.opnameId).join('|');
    if (pageNum > 1 && sig && sig === prevPageSignature) {
      break;
    }
    prevPageSignature = sig;

    for (const it of validItems) {
      if (!foundMap.has(it.opnameId)) {
        foundMap.set(it.opnameId, {
          opnameId: it.opnameId,
          detailUrl: new URL(it.href, 'https://erp.esb.co.id').toString(),
          rowCells: it.cells
        });
      }
    }

    const nextLoc = page
      .locator("ul.pagination li.next:not(.disabled) a, a[rel='next']:not(.disabled)")
      .first();
    const hasNext =
      (await nextLoc.count().catch(() => 0)) > 0 &&
      (await nextLoc.isVisible().catch(() => false));

    if (!hasNext) break;

    await nextLoc.click({ timeout: 10000 });
    await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
    await waitForGridReady(page);
    pageNum += 1;
  }

  return Array.from(foundMap.values());
}

/**
 * Di dalam tab baru (/stock-opname/view?id=SP...), klik tombol Export Data & tangkap file Excel-nya.
 */
async function exportSingleStockOpnameInTab(detailTab, soItem, filesDir) {
  await detailTab.goto(soItem.detailUrl, {
    waitUntil: 'domcontentloaded',
    timeout: settings.pageTimeoutMs || 45000
  });
  await detailTab.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await detailTab.waitForTimeout(600);

  const destPath = path.join(filesDir, `${soItem.opnameId}.xlsx`);
  const clickStartMs = Date.now();

  // Siapkan listener download Playwright (baik di detailTab maupun popup tab jika target=_blank)
  const downloadPromise = detailTab.waitForEvent('download', { timeout: 30000 }).catch(() => null);
  const popupDownloadPromise = detailTab
    .context()
    .waitForEvent('page', { timeout: 10000 })
    .then(async (popup) => {
      const dl = await popup.waitForEvent('download', { timeout: 25000 }).catch(() => null);
      await popup.close().catch(() => {});
      return dl;
    })
    .catch(() => null);

  // Cari tombol Export Data pada halaman detail Stock Opname
  const exportSelectors = [
    "a[href*='/stock-opname/export']",
    "a:has-text('Export Data')",
    "button:has-text('Export Data')",
    "#exportExcel",
    "#btnExport",
    "a.btn:has-text('Export')",
    "button.btn:has-text('Export')",
    "button.dropdown-toggle:has(i.glyphicon-export)",
    "a.dropdown-toggle:has(i.glyphicon-export)",
    "button:has(i.fa-file-excel-o)",
    "a:has(i.fa-file-excel-o)"
  ];

  let clickedExport = false;
  let directHref = '';

  for (const sel of exportSelectors) {
    const loc = detailTab.locator(sel).first();
    if ((await loc.count().catch(() => 0)) === 0) continue;
    if (!(await loc.isVisible().catch(() => false))) continue;

    directHref = (await loc.getAttribute('href').catch(() => '')) || '';

    // Jika berupa link langsung ke URL export (bukan '#' atau 'javascript:')
    if (
      directHref &&
      !directHref.startsWith('#') &&
      !directHref.toLowerCase().startsWith('javascript:')
    ) {
      const fullExportUrl = new URL(directHref, 'https://erp.esb.co.id').toString();
      try {
        const resp = await detailTab.context().request.get(fullExportUrl, {
          timeout: 35000,
          maxRedirects: 5
        });
        if (resp.ok()) {
          const buf = await resp.body();
          // Cek ZIP/XLSX ('PK') atau BIFF/HTML XLS
          if (
            buf &&
            buf.length > 100 &&
            ((buf[0] === 0x50 && buf[1] === 0x4b) ||
              (buf[0] === 0xd0 && buf[1] === 0xcf) ||
              buf.slice(0, 60).toString('utf8').toLowerCase().includes('<table'))
          ) {
            fs.writeFileSync(destPath, buf);
            return { savedPath: destPath, fileName: `${soItem.opnameId}.xlsx` };
          }
        }
      } catch (_) {}
    }

    await loc.click({ timeout: 8000 });
    clickedExport = true;
    await detailTab.waitForTimeout(500);

    // Jika klik membuka dropdown Krajee ExportMenu -> pilih Excel 2007+ (.xlsx) / Excel
    const subExcel = detailTab
      .locator(
        ".dropdown-menu:visible a.export-xls, .dropdown-menu:visible a[data-format*='Excel2007' i], .dropdown-menu:visible a:has-text('Excel 2007'), .dropdown-menu:visible a:has-text('Excel'), .dropdown-menu:visible a:has-text('XLSX')"
      )
      .first();
    if ((await subExcel.count().catch(() => 0)) > 0) {
      await subExcel.click({ timeout: 6000 }).catch(() => {});
      await detailTab.waitForTimeout(400);
    }

    // Jika muncul dialog konfirmasi Krajee ("Ok" untuk lanjut export)
    const confirmBtn = detailTab
      .locator(
        ".bootstrap-dialog .modal-footer .btn-primary:visible, .bootstrap-dialog .btn-warning:visible, button.swal2-confirm:visible, .modal.in .modal-footer .btn-primary:visible"
      )
      .first();
    if ((await confirmBtn.count().catch(() => 0)) > 0) {
      await confirmBtn.click({ timeout: 4000 }).catch(() => {});
    }

    break;
  }

  if (!clickedExport) {
    throw new Error(
      `Tombol Export Data tidak ditemukan pada detail ${soItem.opnameId} (${soItem.detailUrl})`
    );
  }

  // Layer 1: Tangkap event download Playwright
  const dlObj = await Promise.race([
    downloadPromise,
    popupDownloadPromise,
    detailTab.waitForTimeout(12000).then(() => null)
  ]);

  if (dlObj) {
    const suggested = dlObj.suggestedFilename() || `${soItem.opnameId}.xlsx`;
    const ext = path.extname(suggested) || '.xlsx';
    const finalPath = path.join(filesDir, `${soItem.opnameId}${ext}`);
    await dlObj.saveAs(finalPath);
    return { savedPath: finalPath, fileName: suggested };
  }

  // Layer 2: Cek folder Downloads Windows apabila Chrome menyimpan langsung tanpa event download
  const userDownloads = path.join(os.homedir(), 'Downloads');
  for (let w = 0; w < 18; w++) {
    if (fs.existsSync(userDownloads)) {
      const candidates = fs
        .readdirSync(userDownloads)
        .filter((n) => /\.(xlsx|xls)$/i.test(n) && !n.startsWith('~$') && !n.endsWith('.crdownload'))
        .map((n) => {
          const fp = path.join(userDownloads, n);
          const st = fs.statSync(fp);
          return { n, fp, mtimeMs: st.mtimeMs, size: st.size };
        })
        .filter((f) => f.mtimeMs >= clickStartMs - 2000 && f.size > 100)
        .sort((a, b) => b.mtimeMs - a.mtimeMs);

      const exactMatch =
        candidates.find((c) => c.n.includes(soItem.opnameId)) || candidates[0];
      if (exactMatch) {
        const ext = path.extname(exactMatch.n) || '.xlsx';
        const finalPath = path.join(filesDir, `${soItem.opnameId}${ext}`);
        fs.copyFileSync(exactMatch.fp, finalPath);
        return { savedPath: finalPath, fileName: exactMatch.n };
      }
    }

    // Layer 3: Cek apabila ESB menaruh file export di #toggle-report-queue
    const queueHref = await detailTab
      .evaluate((opId) => {
        const links = Array.from(
          document.querySelectorAll(
            '.dropdown-report-queue a.report-queue-download-btn, a[href*="/download/s3-report-file"]'
          )
        );
        const found = links.find((a) => decodeURIComponent(a.href || '').includes(opId));
        return found ? found.getAttribute('href') : '';
      }, soItem.opnameId)
      .catch(() => '');

    if (queueHref) {
      const fullQueueUrl = new URL(queueHref, 'https://erp.esb.co.id').toString();
      const resp = await detailTab.context().request.get(fullQueueUrl, { timeout: 35000 });
      if (resp.ok()) {
        const buf = await resp.body();
        if (buf && buf.length > 100) {
          fs.writeFileSync(destPath, buf);
          return { savedPath: destPath, fileName: `${soItem.opnameId}.xlsx` };
        }
      }
    }

    await detailTab.waitForTimeout(1000);
  }

  throw new Error(`Timeout menunggu file Excel terunduh untuk ${soItem.opnameId}.`);
}

/**
 * Orkestrasi penuh Stock Opname:
 * Filter Tanggal (30/31) & Branch -> Scan jumlah data -> Buka tiap detail di Tab Baru ->
 * Export semua Excel -> Konversi ke JSON & Gabungkan jadi 1 file Excel utuh.
 */
async function runStockOpnameBatchScraper(
  mainPage,
  { opnameDate, branch, shouldStop, onProgress }
) {
  const runId = generateSoRunId();
  const soExportsRoot = path.resolve(__dirname, '../../data/so-exports');
  const runDir = path.join(soExportsRoot, runId);
  const filesDir = path.join(runDir, 'files');
  fs.mkdirSync(filesDir, { recursive: true });

  onProgress?.({
    stage: 'checking',
    percent: 5,
    message: 'Memeriksa sesi login & halaman Stock Opname ESB...'
  });

  let session = await evaluateSessionState(mainPage);
  if (!session.isEsbDomain || !session.loggedIn) {
    throw new Error(
      session.soReason ||
        'Wajib sudah login di https://erp.esb.co.id terlebih dahulu sebelum menjalankan Stock Opname scraper.'
    );
  }

  if (!session.onStockOpnamePage) {
    const soUrl = getStockOpnameUrl();
    onProgress?.({
      stage: 'navigating',
      percent: 8,
      message: `Membuka halaman ${soUrl}...`
    });
    await mainPage.goto(soUrl, {
      waitUntil: 'domcontentloaded',
      timeout: settings.pageTimeoutMs || 45000
    });
    await mainPage
      .waitForSelector('#trstockopnameheadform-stockopnamedate', { timeout: 15000 })
      .catch(() => {});
    session = await evaluateSessionState(mainPage);
  }

  if (!session.loggedIn || !session.onStockOpnamePage || !session.hasSoDateInput) {
    throw new Error(
      session.soReason || 'Halaman https://erp.esb.co.id/stock-opname belum siap.'
    );
  }

  // 1. Terapkan filter Tanggal (30/31) & Branch
  onProgress?.({
    stage: 'filtering',
    percent: 12,
    message: `Menerapkan filter Tanggal ${toDmy(opnameDate)} & Branch "${branch || 'ALL'}"...`
  });
  const filterInfo = await applyStockOpnameFilters(mainPage, { opnameDate, branch });

  if (shouldStop?.()) throw new Error('Proses dihentikan oleh pengguna.');

  // 2. Scan seluruh halaman untuk menghitung ada berapa dokumen SP...
  const soLinks = await collectAllStockOpnameLinks(mainPage, { shouldStop, onProgress });
  const totalDocs = soLinks.length;

  if (totalDocs === 0) {
    throw new Error(
      `Tidak ditemukan data Stock Opname pada tanggal ${filterInfo.rangeVal} untuk Branch "${filterInfo.branchMatched}".`
    );
  }

  onProgress?.({
    stage: 'exporting-details',
    percent: 25,
    totalFound: totalDocs,
    processedCount: 0,
    message: `Ditemukan ${totalDocs} dokumen Stock Opname. Membuka tab baru untuk export satu per satu...`
  });

  // 3. Buka 1 Tab Baru khusus detail agar halaman filter utama TIDAK ter-reset!
  const detailTab = await mainPage.context().newPage();
  const parsedDocs = [];
  const failedDocs = [];

  try {
    for (let idx = 0; idx < soLinks.length; idx++) {
      if (shouldStop?.()) {
        throw new Error('Proses dihentikan oleh pengguna.');
      }

      const item = soLinks[idx];
      const pct = 25 + Math.round(((idx + 1) / totalDocs) * 65);
      onProgress?.({
        stage: 'exporting-details',
        percent: pct,
        totalFound: totalDocs,
        processedCount: idx + 1,
        currentOpnameId: item.opnameId,
        message: `[${idx + 1}/${totalDocs}] Membuka detail & export ${item.opnameId} di tab terpisah...`
      });

      try {
        const exported = await exportSingleStockOpnameInTab(detailTab, item, filesDir);
        const parsed = parseSingleStockOpnameExcel(exported.savedPath, {
          opnameId: item.opnameId,
          opnameDate,
          branch: filterInfo.branchMatched !== 'ALL' ? filterInfo.branchMatched : '',
          fileName: exported.fileName
        });
        parsedDocs.push(parsed);
      } catch (itemErr) {
        failedDocs.push({
          opnameId: item.opnameId,
          url: item.detailUrl,
          error: itemErr.message
        });
      }
    }
  } finally {
    await detailTab.close().catch(() => {});
  }

  if (parsedDocs.length === 0) {
    throw new Error(
      `Seluruh ${totalDocs} dokumen gagal di-export. Contoh error: ${failedDocs[0]?.error || 'Unknown'}`
    );
  }

  // 4. Gabungkan semua file menjadi 1 Excel utuh + 1 JSON lengkap
  onProgress?.({
    stage: 'merging',
    percent: 94,
    totalFound: totalDocs,
    processedCount: totalDocs,
    message: `Menggabungkan ${parsedDocs.length} file Excel menjadi 1 file Excel & JSON utuh...`
  });

  const manifest = buildMergedStockOpnameOutputs({
    runId,
    filterDate: opnameDate,
    filterBranch: filterInfo.branchMatched,
    parsedDocs,
    failedDocs,
    outputDir: runDir
  });

  return manifest;
}

module.exports = {
  scanBranchesOnStockOpnamePage,
  runStockOpnameBatchScraper,
  generateSoRunId
};

