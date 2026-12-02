function getOrCreateSheetWithHeaders(ss, sheetName, headers) {
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
  }
  if (headers && headers.length > 0) {
    const firstRow =
      sheet.getLastRow() >= 1
        ? sheet.getRange(1, 1, 1, headers.length).getValues()[0]
        : [];
    if (String(firstRow[0] || '') !== headers[0]) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
      sheet.setFrozenRows(1);
    }
  }
  return sheet;
}

function ensureAllSheets(ss) {
  const poSheet = getOrCreateSheetWithHeaders(
    ss,
    APP_CONFIG.SHEETS.PO_GR_DATA,
    APP_CONFIG.PO_GR_HEADERS
  );
  const rawSheet = getOrCreateSheetWithHeaders(
    ss,
    APP_CONFIG.SHEETS.RAW_LAST_EXPORT,
    []
  );
  const logSheet = getOrCreateSheetWithHeaders(
    ss,
    APP_CONFIG.SHEETS.SYNC_LOG,
    APP_CONFIG.SYNC_HEADERS
  );

  let summarySheet = ss.getSheetByName(APP_CONFIG.SHEETS.SUMMARY);
  if (!summarySheet) {
    summarySheet = ss.insertSheet(APP_CONFIG.SHEETS.SUMMARY);
  }
  summarySheet.getRange('A1:B8').setValues([
    ['METRIK MONITORING PO - GR', 'NILAI'],
    ['Total Dokumen PO Tersimpan', '=COUNTA(PO_GR_DATA!A2:A)'],
    ['Jumlah PO BELUM di-GR', '=COUNTIF(PO_GR_DATA!I2:I, "BELUM GR")'],
    ['Total Nominal PO BELUM di-GR', '=SUMIF(PO_GR_DATA!I2:I, "BELUM GR", PO_GR_DATA!H2:H)'],
    ['Jumlah PO SUDAH di-GR', '=COUNTIF(PO_GR_DATA!I2:I, "SUDAH GR")'],
    ['Jumlah PO PARTIAL GR', '=COUNTIF(PO_GR_DATA!I2:I, "PARTIAL GR")'],
    ['Total Nominal GR Masuk', '=SUM(PO_GR_DATA!L2:L)'],
    ['Total Riwayat Sinkronisasi', '=COUNTA(SYNC_LOG!A2:A)']
  ]);
  summarySheet.getRange('A1:B1').setFontWeight('bold');
  summarySheet.setFrozenRows(1);

  return { poSheet, rawSheet, logSheet, summarySheet };
}

function buildPoUniqueKey(branchName, poNumber) {
  return (
    String(branchName || '').trim().toUpperCase() +
    '||' +
    String(poNumber || '').trim().toUpperCase()
  );
}

function formatDateYmd(val) {
  if (!val) return '';
  if (val instanceof Date) {
    return Utilities.formatDate(
      val,
      Session.getScriptTimeZone() || 'Asia/Jakarta',
      'yyyy-MM-dd'
    );
  }
  return String(val).trim().slice(0, 10);
}

/**
 * Menyimpan salinan mentah 28 kolom dari file Excel Purchase Flow Report terakhir ke RAW_LAST_EXPORT.
 */
function writeRawExportSnapshot(rawSheet, rawExport) {
  if (!rawExport || !Array.isArray(rawExport.headers) || rawExport.headers.length === 0) {
    return;
  }
  rawSheet.clearContents();

  const colCount = rawExport.headers.length;
  const meta = rawExport.metadata || {};
  const metaRows = [
    ['Purchase Flow Report (Last Raw Import)', meta.sourceFileName || ''],
    ['Generated At (ESB)', meta.generatedAt || ''],
    ['Period (ESB)', meta.periodText || ''],
    ['Synced At', new Date().toISOString()]
  ].map(function (r) {
    const padded = r.slice();
    while (padded.length < colCount) padded.push('');
    return padded;
  });

  const allOut = metaRows.concat([rawExport.headers], rawExport.rows || []);
  rawSheet.getRange(1, 1, allOut.length, colCount).setValues(allOut);
  rawSheet.getRange(5, 1, 1, colCount).setFontWeight('bold');
  rawSheet.setFrozenRows(5);
}

/**
 * Bulk upsert cepat di memori untuk PO_GR_DATA agar ratusan baris selesai dalam ~1 detik.
 */
function processSyncBatch(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(28000);

  const nowIso = new Date().toISOString();
  const syncId = String(payload.sync_id || 'SYNC-' + Date.now());
  const periodStart = String(payload.period_start || '');
  const periodEnd = String(payload.period_end || '');
  const sourceFile = String(payload.source_file || '');
  const startedAt = String(payload.started_at || nowIso);
  const stats = payload.stats || {};
  const records = Array.isArray(payload.records) ? payload.records : [];

  try {
    const ss = getTargetSpreadsheet();
    const { poSheet, rawSheet, logSheet } = ensureAllSheets(ss);

    if (payload.raw_export) {
      writeRawExportSnapshot(rawSheet, payload.raw_export);
    }

    const numCols = APP_CONFIG.PO_GR_HEADERS.length; // 22 kolom
    const lastRow = poSheet.getLastRow();
    const existingRows =
      lastRow >= 2 ? poSheet.getRange(2, 1, lastRow - 1, numCols).getValues() : [];

    const keyToIndex = {};
    for (let i = 0; i < existingRows.length; i++) {
      const r = existingRows[i];
      const key = buildPoUniqueKey(r[3], r[0]);
      keyToIndex[key] = i;
    }

    const rowsToAppend = [];
    let hasInPlaceUpdates = false;
    let newCount = 0;
    let updatedCount = 0;
    let unchangedCount = 0;
    let failedCount = 0;

    for (let i = 0; i < records.length; i++) {
      const rec = records[i] || {};
      const poNumber = String(rec.po_number || '').trim();
      const docType = String(rec.doc_type || 'PO').trim();
      const poDate = formatDateYmd(rec.po_date);
      const branchName = String(rec.branch_name || '-').trim();
      const supplierName = String(rec.supplier_name || '-').trim();
      const prNumber = String(rec.pr_number || '').trim();
      const prDate = formatDateYmd(rec.pr_date);
      const poTotal = Number(rec.po_total || 0);
      const grStatus = String(rec.gr_status || 'BELUM GR').trim();
      const grNumber = String(rec.gr_number || '').trim();
      const grDate = formatDateYmd(rec.gr_date);
      const grTotal = Number(rec.gr_total || 0);
      const selisih = Number(rec.selisih_po_gr || poTotal - grTotal);
      const invNumber = String(rec.invoice_number || '').trim();
      const invTotal = Number(rec.invoice_total || 0);
      const payNumber = String(rec.payment_number || '').trim();
      const payTotal = Number(rec.payment_total || 0);
      const retNumber = String(rec.return_number || '').trim();
      const retTotal = Number(rec.return_total || 0);
      const recSourceFile = String(rec.source_file || sourceFile);

      if (!poNumber) {
        failedCount++;
        continue;
      }

      const key = buildPoUniqueKey(branchName, poNumber);
      const existIdx = keyToIndex[key];

      if (existIdx === undefined) {
        const newRow = [
          poNumber,
          docType,
          poDate,
          branchName,
          supplierName,
          prNumber,
          prDate,
          poTotal,
          grStatus,
          grNumber,
          grDate,
          grTotal,
          selisih,
          invNumber,
          invTotal,
          payNumber,
          payTotal,
          retNumber,
          retTotal,
          recSourceFile,
          nowIso,
          nowIso
        ];
        rowsToAppend.push(newRow);
        keyToIndex[key] = -1;
        newCount++;
      } else if (existIdx >= 0) {
        const cur = existingRows[existIdx];
        const changed =
          String(cur[8] || '').trim() !== grStatus ||
          String(cur[9] || '').trim() !== grNumber ||
          Number(cur[7] || 0) !== poTotal ||
          Number(cur[11] || 0) !== grTotal ||
          String(cur[13] || '').trim() !== invNumber ||
          String(cur[15] || '').trim() !== payNumber ||
          String(cur[17] || '').trim() !== retNumber;

        if (changed) {
          existingRows[existIdx] = [
            poNumber,
            docType,
            poDate,
            branchName,
            supplierName,
            prNumber,
            prDate,
            poTotal,
            grStatus,
            grNumber,
            grDate,
            grTotal,
            selisih,
            invNumber,
            invTotal,
            payNumber,
            payTotal,
            retNumber,
            retTotal,
            recSourceFile,
            cur[20] || nowIso,
            nowIso
          ];
          hasInPlaceUpdates = true;
          updatedCount++;
        } else {
          unchangedCount++;
        }
      } else {
        unchangedCount++;
      }
    }

    if (hasInPlaceUpdates && existingRows.length > 0) {
      poSheet.getRange(2, 1, existingRows.length, numCols).setValues(existingRows);
    }

    if (rowsToAppend.length > 0) {
      const appendStartRow = poSheet.getLastRow() + 1;
      poSheet.getRange(appendStartRow, 1, rowsToAppend.length, numCols).setValues(rowsToAppend);
    }

    upsertSyncLog(logSheet, {
      syncId: syncId,
      startedAt: startedAt,
      finishedAt: nowIso,
      periodStart: periodStart,
      periodEnd: periodEnd,
      sourceFile: sourceFile,
      batchFound: records.length,
      belumGr: Number(stats.belumGrCount || 0),
      sudahGr: Number(stats.sudahGrCount || 0),
      newRecords: newCount,
      updatedRecords: updatedCount,
      unchangedRecords: unchangedCount,
      status: failedCount > 0 ? 'Partial' : 'Success',
      errorMessage: ''
    });

    return {
      ok: true,
      sync_id: syncId,
      new_records: newCount,
      updated_records: updatedCount,
      unchanged_records: unchangedCount,
      failed_records: failedCount
    };
  } catch (err) {
    try {
      const ss = getTargetSpreadsheet();
      const { logSheet } = ensureAllSheets(ss);
      upsertSyncLog(logSheet, {
        syncId: syncId,
        startedAt: startedAt,
        finishedAt: nowIso,
        periodStart: periodStart,
        periodEnd: periodEnd,
        sourceFile: sourceFile,
        batchFound: records.length,
        belumGr: 0,
        sudahGr: 0,
        newRecords: 0,
        updatedRecords: 0,
        unchangedRecords: 0,
        status: 'Failed',
        errorMessage: err.message
      });
    } catch (_) {}
    throw err;
  } finally {
    lock.releaseLock();
  }
}

function upsertSyncLog(logSheet, entry) {
  const numCols = APP_CONFIG.SYNC_HEADERS.length; // 14 kolom
  const lastRow = logSheet.getLastRow();
  if (lastRow >= 2) {
    const ids = logSheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === entry.syncId) {
        const rowNum = i + 2;
        const cur = logSheet.getRange(rowNum, 1, 1, numCols).getValues()[0];
        logSheet.getRange(rowNum, 1, 1, numCols).setValues([
          [
            entry.syncId,
            cur[1] || entry.startedAt,
            entry.finishedAt,
            entry.periodStart || cur[3],
            entry.periodEnd || cur[4],
            entry.sourceFile || cur[5],
            Number(cur[6] || 0) + entry.batchFound,
            entry.belumGr || Number(cur[7] || 0),
            entry.sudahGr || Number(cur[8] || 0),
            Number(cur[9] || 0) + entry.newRecords,
            Number(cur[10] || 0) + entry.updatedRecords,
            Number(cur[11] || 0) + entry.unchangedRecords,
            entry.status,
            entry.errorMessage || cur[13] || ''
          ]
        ]);
        return;
      }
    }
  }

  logSheet.appendRow([
    entry.syncId,
    entry.startedAt,
    entry.finishedAt,
    entry.periodStart,
    entry.periodEnd,
    entry.sourceFile,
    entry.batchFound,
    entry.belumGr,
    entry.sudahGr,
    entry.newRecords,
    entry.updatedRecords,
    entry.unchangedRecords,
    entry.status,
    entry.errorMessage
  ]);
}
