const fs = require('fs');
const path = require('path');
const settings = require('../../config/settings.json');
const { sendBatch } = require('./sheets');

const logFilePath = path.resolve(__dirname, '../../data/logs/activity.log');

function generateSyncId() {
  const now = new Date();
  const ymd = now.toISOString().slice(0, 10).replace(/-/g, '');
  const hms = now.toTimeString().slice(0, 8).replace(/:/g, '');
  return `SYNC-${ymd}-${hms}`;
}

function appendFileLog(entry) {
  try {
    fs.mkdirSync(path.dirname(logFilePath), { recursive: true });
    fs.appendFileSync(logFilePath, JSON.stringify(entry) + '\n', 'utf8');
  } catch (_) {}
}

/**
 * Mengirim hasil konversi Excel (PO_GR_DATA + RAW_LAST_EXPORT) ke Google Apps Script secara batch.
 */
async function syncParsedExcelToSheets({
  parsedExcel,
  periodStart,
  periodEnd,
  onProgress,
  trigger = 'SCRIPT',
  profile = 'outlet'
}) {
  const syncId = generateSyncId();
  const startedAt = new Date().toISOString();
  const batchSize = settings.batchSize || 150;

  const records = parsedExcel.records || [];
  const rawHeaders = parsedExcel.headers || [];
  const rawRows = parsedExcel.rawRows || [];
  const sourceFile = parsedExcel.metadata?.sourceFileName || 'Purchase Flow Report.xlsx';

  const effectiveStart = periodStart || parsedExcel.metadata?.periodStart || '';
  const effectiveEnd = periodEnd || parsedExcel.metadata?.periodEnd || '';

  const batches = [];
  for (let i = 0; i < records.length; i += batchSize) {
    batches.push(records.slice(i, i + batchSize));
  }
  if (batches.length === 0) {
    batches.push([]);
  }

  const totals = {
    sync_id: syncId,
    source_file: sourceFile,
    total_found: records.length,
    belum_gr_count: parsedExcel.stats?.belumGrCount || 0,
    sudah_gr_count: parsedExcel.stats?.sudahGrCount || 0,
    sudah_pi_count: parsedExcel.stats?.sudahPiCount || 0,
    sudah_pp_count: parsedExcel.stats?.sudahPpCount || 0,
    sudah_rp_count: parsedExcel.stats?.sudahRpCount || 0,
    sent_records: 0,
    new_records: 0,
    updated_records: 0,
    unchanged_records: 0,
    deleted_records: 0,
    failed_records: 0
  };

  const allActiveKeys = records
    .filter((r) => r && r.po_number)
    .map(
      (r) =>
        `${String(r.branch_name || '-').trim().toUpperCase()}||${String(r.po_number || '').trim().toUpperCase()}`
    );

  for (let idx = 0; idx < batches.length; idx++) {
    const batch = batches[idx];
    const isFirstBatch = idx === 0;
    const isFinalBatch = idx === batches.length - 1;

    const pct = 91 + Math.round(((idx + 1) / batches.length) * 8);
    onProgress?.({
      stage: 'syncing',
      percent: pct,
      message: `Mengirim batch ${idx + 1}/${batches.length} (${batch.length} PO) ke Google Spreadsheet...`
    });

    const result = await sendBatch({
      syncId,
      periodStart: effectiveStart,
      periodEnd: effectiveEnd,
      sourceFile,
      stats: parsedExcel.stats,
      rawExport: isFirstBatch
        ? {
            metadata: parsedExcel.metadata,
            headers: rawHeaders,
            rows: rawRows.slice(0, 2000)
          }
        : null,
      records: batch,
      batchIndex: idx + 1,
      totalBatches: batches.length,
      startedAt,
      isFinalBatch,
      activeKeys: isFinalBatch ? allActiveKeys : null,
      branchFilter: isFinalBatch ? parsedExcel.metadata?.branchFilter || '' : '',
      supplierFilter: isFinalBatch ? parsedExcel.metadata?.supplierFilter || '' : '',
      trigger,
      profile
    });

    totals.sent_records += batch.length;
    totals.new_records += Number(result.new_records || 0);
    totals.updated_records += Number(result.updated_records || 0);
    totals.unchanged_records += Number(result.unchanged_records || 0);
    totals.deleted_records += Number(result.deleted_records || 0);
    totals.failed_records += Number(result.failed_records || 0);
  }

  appendFileLog({
    timestamp: new Date().toISOString(),
    type: 'EXCEL_SYNC_COMPLETE',
    periodStart: effectiveStart,
    periodEnd: effectiveEnd,
    ...totals
  });

  return totals;
}

module.exports = {
  generateSyncId,
  appendFileLog,
  syncParsedExcelToSheets
};
