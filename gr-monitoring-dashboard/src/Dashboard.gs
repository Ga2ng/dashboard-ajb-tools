/**
 * Membaca data PO_GR_DATA & SYNC_LOG secara read-only untuk Dashboard Monitoring Online.
 */
function getDashboardData(filters) {
  const f = filters || {};
  const ss = getTargetSpreadsheet();
  const { poSheet, logSheet } = ensureAllSheets(ss);

  const numCols = APP_CONFIG.PO_GR_HEADERS.length;
  const lastRow = poSheet.getLastRow();
  const rawRows = lastRow >= 2 ? poSheet.getRange(2, 1, lastRow - 1, numCols).getValues() : [];

  const allRecords = [];
  const outletSet = {};
  const supplierSet = {};

  for (let i = 0; i < rawRows.length; i++) {
    const r = rawRows[i];
    const poNumber = String(r[0] || '').trim();
    if (!poNumber) continue;

    const poDate = formatDateYmd(r[2]);
    const branch = String(r[3] || '-').trim();
    const supplier = String(r[4] || '-').trim();
    const grStatus = String(r[8] || 'BELUM GR').trim();

    outletSet[branch] = true;
    supplierSet[supplier] = true;

    allRecords.push({
      po_number: poNumber,
      doc_type: String(r[1] || 'PO'),
      po_date: poDate,
      branch_name: branch,
      supplier_name: supplier,
      po_total: Number(r[7] || 0),
      gr_status: grStatus,
      gr_number: String(r[9] || ''),
      gr_date: formatDateYmd(r[10]),
      gr_total: Number(r[11] || 0),
      selisih_po_gr: Number(r[12] || 0),
      invoice_number: String(r[13] || ''),
      payment_number: String(r[15] || ''),
      last_synced_at: String(r[21] || '')
    });
  }

  const startDate = f.startDate || '';
  const endDate = f.endDate || '';
  const outletFilter = f.outlet || 'ALL';
  const supplierFilter = f.supplier || 'ALL';
  const statusFilter = f.grStatus || 'ALL';

  // Pertama filter berdasarkan periode, outlet, supplier (untuk KPI proporsi Belum GR vs Sudah GR)
  const baseFiltered = allRecords.filter(function (item) {
    if (startDate && item.po_date < startDate) return false;
    if (endDate && item.po_date > endDate) return false;
    if (outletFilter !== 'ALL' && item.branch_name !== outletFilter) return false;
    if (supplierFilter !== 'ALL' && item.supplier_name !== supplierFilter) return false;
    return true;
  });

  let belumGrCount = 0;
  let belumGrNominal = 0;
  let sudahGrCount = 0;
  let sudahGrNominal = 0;
  let partialGrCount = 0;
  let totalPoNominal = 0;

  const belumGrByOutlet = {};
  const belumGrBySupplier = {};
  const poByDay = {};

  for (let i = 0; i < baseFiltered.length; i++) {
    const it = baseFiltered[i];
    totalPoNominal += it.po_total;
    poByDay[it.po_date] = (poByDay[it.po_date] || 0) + 1;

    if (it.gr_status === 'BELUM GR') {
      belumGrCount++;
      belumGrNominal += it.po_total;
      belumGrByOutlet[it.branch_name] = (belumGrByOutlet[it.branch_name] || 0) + 1;
      belumGrBySupplier[it.supplier_name] = (belumGrBySupplier[it.supplier_name] || 0) + 1;
    } else if (it.gr_status === 'SUDAH GR') {
      sudahGrCount++;
      sudahGrNominal += it.gr_total;
    } else if (it.gr_status === 'PARTIAL GR') {
      partialGrCount++;
      sudahGrNominal += it.gr_total;
      belumGrByOutlet[it.branch_name] = (belumGrByOutlet[it.branch_name] || 0) + 1;
    }
  }

  // Filter status untuk tabel daftar PO
  const tableRecords =
    statusFilter === 'ALL'
      ? baseFiltered
      : baseFiltered.filter(function (it) {
          return it.gr_status === statusFilter;
        });

  // Prioritaskan BELUM GR di urutan atas, lalu tanggal terbaru
  tableRecords.sort(function (a, b) {
    const rank = function (s) {
      if (s === 'BELUM GR') return 0;
      if (s === 'PARTIAL GR') return 1;
      return 2;
    };
    const diff = rank(a.gr_status) - rank(b.gr_status);
    if (diff !== 0) return diff;
    return b.po_date.localeCompare(a.po_date) || b.po_number.localeCompare(a.po_number);
  });

  const logCols = APP_CONFIG.SYNC_HEADERS.length;
  const logLastRow = logSheet.getLastRow();
  const rawLogs =
    logLastRow >= 2 ? logSheet.getRange(2, 1, logLastRow - 1, logCols).getValues() : [];

  const syncHistory = rawLogs
    .slice(-20)
    .reverse()
    .map(function (l) {
      return {
        sync_id: String(l[0] || ''),
        finished_at: String(l[2] || ''),
        period_start: formatDateYmd(l[3]),
        period_end: formatDateYmd(l[4]),
        source_file: String(l[5] || ''),
        total_po: Number(l[6] || 0),
        belum_gr: Number(l[7] || 0),
        sudah_gr: Number(l[8] || 0),
        new_records: Number(l[9] || 0),
        updated_records: Number(l[10] || 0),
        status: String(l[12] || '-'),
        error_message: String(l[13] || '')
      };
    });

  const lastSync = syncHistory.length > 0 ? syncHistory[0] : null;

  return {
    spreadsheetName: ss.getName(),
    overview: {
      totalPeriodPo: baseFiltered.length,
      totalPoNominal: totalPoNominal,
      belumGrCount: belumGrCount,
      belumGrNominal: belumGrNominal,
      sudahGrCount: sudahGrCount,
      sudahGrNominal: sudahGrNominal,
      partialGrCount: partialGrCount,
      lastSyncAt: lastSync ? lastSync.finished_at : '-',
      lastSyncStatus: lastSync ? lastSync.status : 'Belum ada sinkronisasi'
    },
    options: {
      outlets: Object.keys(outletSet).sort(),
      suppliers: Object.keys(supplierSet).sort()
    },
    analytics: {
      belumGrByOutlet: belumGrByOutlet,
      belumGrBySupplier: belumGrBySupplier,
      poByDay: poByDay
    },
    records: tableRecords,
    syncHistory: syncHistory
  };
}
