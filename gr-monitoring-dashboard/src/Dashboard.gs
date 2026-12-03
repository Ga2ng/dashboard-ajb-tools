/**
 * Membaca data PO_FLOW_DATA & menghitung progres PO -> GR -> PI -> PP
 * secara global maupun per 16 Outlet sesuai rentang tanggal filter.
 */
function getCurrentMonthRangeWib() {
  const now = new Date();
  const ym = Utilities.formatDate(now, 'Asia/Jakarta', 'yyyy-MM');
  const parts = ym.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const lastDay = new Date(year, month, 0).getDate();
  return {
    startDate: ym + '-01',
    endDate: ym + '-' + (lastDay < 10 ? '0' + lastDay : String(lastDay))
  };
}

function getDashboardData(filters) {
  const f = filters || {};
  const ss = getTargetSpreadsheet();
  const { poSheet, logSheet } = ensureAllSheets(ss);

  const defaultRange = getCurrentMonthRangeWib();
  const startDate = f.startDate ? String(f.startDate).slice(0, 10) : defaultRange.startDate;
  const endDate = f.endDate ? String(f.endDate).slice(0, 10) : defaultRange.endDate;
  const outletFilter = f.outlet || 'ALL';
  const supplierFilter = f.supplier || 'ALL';
  const stageFilter = f.stage || 'ALL';

  const numCols = APP_CONFIG.PO_FLOW_HEADERS.length;
  const lastRow = poSheet.getLastRow();
  const rawRows = lastRow >= 2 ? poSheet.getRange(2, 1, lastRow - 1, numCols).getValues() : [];

  const allRecords = [];
  const supplierSet = {};
  const dynamicOutletSet = {};

  for (let i = 0; i < APP_CONFIG.KNOWN_OUTLETS.length; i++) {
    dynamicOutletSet[APP_CONFIG.KNOWN_OUTLETS[i]] = true;
  }

  for (let i = 0; i < rawRows.length; i++) {
    const r = rawRows[i];
    const poNumber = String(r[0] || '').trim();
    if (!poNumber) continue;

    const poDate = formatDateYmd(r[1]);
    const branchName = String(r[2] || '-').trim();
    const supplierName = String(r[3] || '-').trim();
    const poTotal = Number(r[5] || 0);

    const isGr = String(r[7] || '') === 'SUDAH' || Boolean(String(r[8] || '').trim());
    const isPi = String(r[11] || '') === 'SUDAH' || Boolean(String(r[12] || '').trim());
    const isPp = String(r[15] || '') === 'SUDAH' || Boolean(String(r[16] || '').trim());

    let flowStage = 'BELUM_GR';
    if (isPp) flowStage = 'SUDAH_PP';
    else if (isPi) flowStage = 'SUDAH_PI';
    else if (isGr) flowStage = 'SUDAH_GR';

    dynamicOutletSet[branchName] = true;
    if (supplierName && supplierName !== '-') {
      supplierSet[supplierName] = true;
    }

    allRecords.push({
      po_number: poNumber,
      po_date: poDate,
      branch_name: branchName,
      supplier_name: supplierName,
      pr_number: String(r[4] || ''),
      po_total: poTotal,
      flow_stage: flowStage,
      has_gr: isGr,
      gr_number: String(r[8] || ''),
      gr_date: formatDateYmd(r[9]),
      gr_total: Number(r[10] || 0),
      has_pi: isPi,
      pi_number: String(r[12] || ''),
      pi_date: formatDateYmd(r[13]),
      pi_total: Number(r[14] || 0),
      has_pp: isPp,
      pp_number: String(r[16] || ''),
      pp_date: formatDateYmd(r[17]),
      pp_total: Number(r[18] || 0),
      updated_at: String(r[22] || '')
    });
  }

  // Filter berdasarkan rentang tanggal PO & supplier terlebih dahulu untuk rekap 16 Outlet
  const periodFiltered = allRecords.filter(function (item) {
    if (startDate && item.po_date < startDate) return false;
    if (endDate && item.po_date > endDate) return false;
    if (supplierFilter !== 'ALL' && item.supplier_name !== supplierFilter) return false;
    return true;
  });

  // Inisialisasi objek rekap untuk ke-16 Outlet
  const outletMap = {};
  const orderedOutlets = APP_CONFIG.KNOWN_OUTLETS.slice();
  const extraOutlets = Object.keys(dynamicOutletSet)
    .filter(function (b) {
      return orderedOutlets.indexOf(b) === -1 && b !== '-';
    })
    .sort();
  const fullOutletList = orderedOutlets.concat(extraOutlets);

  for (let i = 0; i < fullOutletList.length; i++) {
    const bName = fullOutletList[i];
    outletMap[bName] = {
      branch_name: bName,
      total_po: 0,
      po_nominal: 0,
      sudah_gr: 0,
      belum_gr: 0,
      gr_pct: 0,
      sudah_pi: 0,
      belum_pi: 0,
      pi_pct: 0,
      sudah_pp: 0,
      belum_pp: 0,
      pp_pct: 0
    };
  }

  for (let i = 0; i < periodFiltered.length; i++) {
    const rec = periodFiltered[i];
    if (!outletMap[rec.branch_name]) {
      outletMap[rec.branch_name] = {
        branch_name: rec.branch_name,
        total_po: 0,
        po_nominal: 0,
        sudah_gr: 0,
        belum_gr: 0,
        gr_pct: 0,
        sudah_pi: 0,
        belum_pi: 0,
        pi_pct: 0,
        sudah_pp: 0,
        belum_pp: 0,
        pp_pct: 0
      };
      fullOutletList.push(rec.branch_name);
    }
    const st = outletMap[rec.branch_name];
    st.total_po += 1;
    st.po_nominal += rec.po_total;
    if (rec.has_gr) st.sudah_gr += 1;
    else st.belum_gr += 1;
    if (rec.has_pi) st.sudah_pi += 1;
    else st.belum_pi += 1;
    if (rec.has_pp) st.sudah_pp += 1;
    else st.belum_pp += 1;
  }

  const outletProgress = fullOutletList.map(function (bName) {
    const st = outletMap[bName];
    const n = st.total_po;
    st.gr_pct = n > 0 ? Math.round((st.sudah_gr / n) * 1000) / 10 : 0;
    st.pi_pct = n > 0 ? Math.round((st.sudah_pi / n) * 1000) / 10 : 0;
    st.pp_pct = n > 0 ? Math.round((st.sudah_pp / n) * 1000) / 10 : 0;
    return st;
  });

  // Terapkan filter Outlet untuk KPI atas & Tabel Detail
  const scopedRecords =
    outletFilter === 'ALL'
      ? periodFiltered
      : periodFiltered.filter(function (it) {
          return it.branch_name === outletFilter;
        });

  let kpiTotalPo = scopedRecords.length;
  let kpiPoNominal = 0;
  let kpiSudahGr = 0;
  let kpiGrNominal = 0;
  let kpiSudahPi = 0;
  let kpiPiNominal = 0;
  let kpiSudahPp = 0;
  let kpiPpNominal = 0;

  for (let i = 0; i < scopedRecords.length; i++) {
    const it = scopedRecords[i];
    kpiPoNominal += it.po_total;
    if (it.has_gr) {
      kpiSudahGr += 1;
      kpiGrNominal += it.gr_total;
    }
    if (it.has_pi) {
      kpiSudahPi += 1;
      kpiPiNominal += it.pi_total;
    }
    if (it.has_pp) {
      kpiSudahPp += 1;
      kpiPpNominal += it.pp_total;
    }
  }

  // Filter status progres (GR / PI / PP) untuk tabel
  const tableRecords = scopedRecords.filter(function (it) {
    if (stageFilter === 'ALL') return true;
    if (stageFilter === 'SUDAH_GR') return it.has_gr;
    if (stageFilter === 'BELUM_GR') return !it.has_gr;
    if (stageFilter === 'SUDAH_PI') return it.has_pi;
    if (stageFilter === 'BELUM_PI') return !it.has_pi;
    if (stageFilter === 'SUDAH_PP') return it.has_pp;
    if (stageFilter === 'BELUM_PP') return !it.has_pp;
    return true;
  });

  // Riwayat sinkronisasi terakhir
  const logCols = APP_CONFIG.SYNC_HEADERS.length;
  const logLastRow = logSheet.getLastRow();
  const rawLogs =
    logLastRow >= 2 ? logSheet.getRange(2, 1, logLastRow - 1, logCols).getValues() : [];

  const syncHistory = rawLogs
    .slice(-15)
    .reverse()
    .map(function (l) {
      return {
        sync_id: String(l[0] || ''),
        finished_at: String(l[2] || ''),
        period_start: formatDateYmd(l[3]),
        period_end: formatDateYmd(l[4]),
        source_file: String(l[5] || ''),
        total_po: Number(l[6] || 0),
        sudah_gr: Number(l[7] || 0),
        sudah_pi: Number(l[8] || 0),
        sudah_pp: Number(l[9] || 0),
        new_records: Number(l[10] || 0),
        updated_records: Number(l[11] || 0),
        status: String(l[13] || '-')
      };
    });

  const lastSync = syncHistory.length > 0 ? syncHistory[0] : null;

  const responsePayload = {
    spreadsheetName: ss.getName(),
    appliedPeriod: {
      startDate: startDate,
      endDate: endDate
    },
    overview: {
      totalAllStored: allRecords.length,
      totalPo: kpiTotalPo,
      poNominal: kpiPoNominal,
      sudahGr: kpiSudahGr,
      belumGr: kpiTotalPo - kpiSudahGr,
      grPct: kpiTotalPo > 0 ? Math.round((kpiSudahGr / kpiTotalPo) * 1000) / 10 : 0,
      grNominal: kpiGrNominal,
      sudahPi: kpiSudahPi,
      belumPi: kpiTotalPo - kpiSudahPi,
      piPct: kpiTotalPo > 0 ? Math.round((kpiSudahPi / kpiTotalPo) * 1000) / 10 : 0,
      piNominal: kpiPiNominal,
      sudahPp: kpiSudahPp,
      belumPp: kpiTotalPo - kpiSudahPp,
      ppPct: kpiTotalPo > 0 ? Math.round((kpiSudahPp / kpiTotalPo) * 1000) / 10 : 0,
      ppNominal: kpiPpNominal,
      lastSyncAt: lastSync ? lastSync.finished_at : '-',
      lastSyncStatus: lastSync ? lastSync.status : 'Belum ada sinkronisasi'
    },
    options: {
      outlets: fullOutletList,
      suppliers: Object.keys(supplierSet).sort()
    },
    outletProgress: outletProgress,
    records: tableRecords,
    syncHistory: syncHistory
  };

  // Pastikan 100% bebas objek Date agar google.script.run tidak pernah gagal serialisasi
  return JSON.parse(JSON.stringify(responsePayload));
}
