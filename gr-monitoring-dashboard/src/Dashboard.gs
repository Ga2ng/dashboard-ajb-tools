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

function isOnlineShopSupplier(supplierName) {
  const s = String(supplierName || '').trim();
  return /^shopee\s*\(\s*toko\s*online\s*\)$/i.test(s) || /shopee.*toko\s*online/i.test(s);
}

function isPettycashSupplier(supplierName) {
  const s = String(supplierName || '').trim().toUpperCase();
  if (!s) return false;
  const list = APP_CONFIG.PETTYCASH_SUPPLIERS || [];
  for (let i = 0; i < list.length; i++) {
    const target = String(list[i] || '').trim().toUpperCase();
    if (target && (s === target || s.indexOf(target) !== -1)) {
      return true;
    }
  }
  return false;
}

function roundPct1(part, whole) {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0;
}

function getDashboardData(filters, authToken, bypassAuthInternal) {
  if (!bypassAuthInternal) {
    const auth = authVerifyAccess(authToken);
    if (!auth.authorized) {
      return JSON.parse(
        JSON.stringify({
          authRequired: true,
          authReason: auth.reason || 'Autentikasi diperlukan.'
        })
      );
    }
  }

  const f = filters || {};
  const scope = normalizeScope(f.scope || f.profile);
  const cfg = getScopeConfig(scope);
  const ss = getTargetSpreadsheet();
  const { poSheet, logSheet } = ensureAllSheets(ss, scope);

  const defaultRange = getCurrentMonthRangeWib();
  const startDate = f.startDate ? String(f.startDate).slice(0, 10) : defaultRange.startDate;
  const endDate = f.endDate ? String(f.endDate).slice(0, 10) : defaultRange.endDate;
  const dateField = String(f.dateField || 'po').toLowerCase() === 'gr' ? 'gr' : 'po';
  const outletFilter = f.outlet || 'ALL';
  const supplierFilter = f.supplier || 'ALL';
  const stageFilter = f.stage || 'ALL';

  const numCols = APP_CONFIG.PO_FLOW_HEADERS.length; // 28 kolom
  const lastRow = poSheet.getLastRow();
  const rawRows = lastRow >= 2 ? poSheet.getRange(2, 1, lastRow - 1, numCols).getValues() : [];

  const allRecords = [];
  const supplierSet = {};
  const dynamicOutletSet = {};

  for (let i = 0; i < cfg.knownBranches.length; i++) {
    dynamicOutletSet[cfg.knownBranches[i]] = true;
  }

  for (let i = 0; i < rawRows.length; i++) {
    const r = rawRows[i];
    const poNumber = String(r[0] || '').trim();
    if (!poNumber) continue;

    const poDate = formatDateYmd(r[1]);
    const branchName = String(r[2] || '-').trim();
    const supplierName = String(r[3] || '-').trim();
    const poTotal = Number(r[5] || 0);
    const isOnlineShop = isOnlineShopSupplier(supplierName);
    const isPettycashOther = !isOnlineShop && isPettycashSupplier(supplierName);
    const poCategory = isOnlineShop ? 'SHOPEE' : isPettycashOther ? 'PETTYCASH' : 'REGULAR';

    const grNumber = String(r[8] || '').trim();
    const hasGr = String(r[7] || '') === 'SUDAH' || Boolean(grNumber);

    const piNumber = String(r[12] || '').trim();
    const hasPi = String(r[11] || '') === 'SUDAH' || Boolean(piNumber);

    const ppNumber = String(r[16] || '').trim();
    const hasPp = String(r[15] || '') === 'SUDAH' || Boolean(ppNumber);

    const rpNumber = String(r[20] || '').trim();
    const rpDate = formatDateYmd(r[21]);
    const hasRp = String(r[19] || '') === 'SUDAH' || Boolean(rpNumber) || Boolean(rpDate);

    const isDeleted = String(r[6] || '').trim().toUpperCase() === 'DELETED';

    let flowStage = 'PO';
    if (isDeleted) flowStage = 'DELETED';
    else if (hasRp) flowStage = 'RP';
    else if (hasPp) flowStage = 'PP';
    else if (hasPi) flowStage = 'PI';
    else if (hasGr) flowStage = 'GR';

    dynamicOutletSet[branchName] = true;
    if (supplierName && supplierName !== '-') {
      supplierSet[supplierName] = true;
    }

    let parsedItems = [];
    const rawItemsStr = String(r[28] || '').trim();
    if (rawItemsStr && rawItemsStr.charAt(0) === '[') {
      try {
        const tmp = JSON.parse(rawItemsStr);
        if (Array.isArray(tmp)) parsedItems = tmp;
      } catch (_) {}
    }

    allRecords.push({
      po_number: poNumber,
      po_date: poDate,
      branch_name: branchName,
      supplier_name: supplierName,
      category: poCategory,
      is_pettycash: isOnlineShop,
      is_online_shop: isOnlineShop,
      is_pettycash_other: isPettycashOther,
      pr_number: String(r[4] || ''),
      po_total: poTotal,
      is_deleted: isDeleted,
      flow_stage: flowStage,
      has_gr: hasGr,
      gr_number: grNumber,
      gr_date: formatDateYmd(r[9]),
      gr_total: Number(r[10] || 0),
      has_pi: hasPi,
      pi_number: piNumber,
      pi_date: formatDateYmd(r[13]),
      pi_total: Number(r[14] || 0),
      has_pp: hasPp,
      pp_number: ppNumber,
      pp_date: formatDateYmd(r[17]),
      pp_total: Number(r[18] || 0),
      has_rp: hasRp,
      rp_number: rpNumber,
      rp_date: rpDate,
      rp_total: Number(r[22] || 0),
      updated_at: String(r[26] || ''),
      items: parsedItems
    });
  }

  // Filter berdasarkan Tanggal PO atau Tanggal GR (jika mode GR, yang tidak punya tanggal GR tidak ditampilkan)
  const dateOnlyFiltered = allRecords.filter(function (item) {
    const targetDate = dateField === 'gr' ? item.gr_date : item.po_date;
    if (dateField === 'gr' && !targetDate) return false;
    if (startDate && targetDate < startDate) return false;
    if (endDate && targetDate > endDate) return false;
    return true;
  });

  // Rekap 16 Outlet pada periode & supplier aktif
  const periodFiltered = dateOnlyFiltered.filter(function (item) {
    if (supplierFilter !== 'ALL' && item.supplier_name !== supplierFilter) return false;
    return true;
  });

  const outletMap = {};
  const orderedOutlets = cfg.knownBranches.slice();
  const extraOutlets = Object.keys(dynamicOutletSet)
    .filter(function (b) {
      return orderedOutlets.indexOf(b) === -1 && b !== '-';
    })
    .sort();
  const fullOutletList = orderedOutlets.concat(extraOutlets);

  function createEmptyOutletStat(bName) {
    return {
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
      pp_pct: 0,
      sudah_rp: 0,
      belum_rp: 0,
      rp_pct: 0,
      // Analitik Online Shop (SHOPEE) & Pettycash Suppliers per Outlet/Branch
      pettycash_po: 0,
      pettycash_nominal: 0,
      pettycash_other_po: 0,
      pettycash_other_nominal: 0,
      pettycash_gr: 0,
      pettycash_pi: 0,
      pettycash_pp: 0,
      pettycash_rp: 0,
      pettycash_gr_pct: 0,
      pettycash_pi_pct: 0,
      pettycash_pp_pct: 0,
      pettycash_rp_pct: 0,
      pettycash_of_outlet_pct: 0,
      pettycash_share_total_pct: 0,
      pettycash_bar_pct: 0
    };
  }

  for (let i = 0; i < fullOutletList.length; i++) {
    outletMap[fullOutletList[i]] = createEmptyOutletStat(fullOutletList[i]);
  }

  for (let i = 0; i < periodFiltered.length; i++) {
    const rec = periodFiltered[i];
    if (rec.is_deleted) continue;
    if (!outletMap[rec.branch_name]) {
      outletMap[rec.branch_name] = createEmptyOutletStat(rec.branch_name);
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

    if (rec.has_rp) st.sudah_rp += 1;
    else st.belum_rp += 1;
  }

  // Hitung Pettycash SHOPEE (TOKO ONLINE) seluruh outlet pada rentang tanggal aktif
  let totalAllOutletsPettycashNominal = 0;
  let maxOutletPettycashNominal = 0;
  const outletTotalNominalDateOnly = {};

  for (let i = 0; i < dateOnlyFiltered.length; i++) {
    const rec = dateOnlyFiltered[i];
    if (rec.is_deleted) continue;
    if (!outletMap[rec.branch_name]) {
      outletMap[rec.branch_name] = createEmptyOutletStat(rec.branch_name);
      fullOutletList.push(rec.branch_name);
    }
    outletTotalNominalDateOnly[rec.branch_name] =
      (outletTotalNominalDateOnly[rec.branch_name] || 0) + rec.po_total;

    if (rec.is_online_shop) {
      const st = outletMap[rec.branch_name];
      st.pettycash_po += 1;
      st.pettycash_nominal += rec.po_total;
      if (rec.has_gr) st.pettycash_gr += 1;
      if (rec.has_pi) st.pettycash_pi += 1;
      if (rec.has_pp) st.pettycash_pp += 1;
      if (rec.has_rp) st.pettycash_rp += 1;
      totalAllOutletsPettycashNominal += rec.po_total;
    } else if (rec.is_pettycash_other) {
      const st = outletMap[rec.branch_name];
      st.pettycash_other_po += 1;
      st.pettycash_other_nominal += rec.po_total;
    }
  }

  for (let i = 0; i < fullOutletList.length; i++) {
    const st = outletMap[fullOutletList[i]];
    if (st.pettycash_nominal > maxOutletPettycashNominal) {
      maxOutletPettycashNominal = st.pettycash_nominal;
    }
  }

  const outletProgress = fullOutletList.map(function (bName) {
    const st = outletMap[bName];
    const n = st.total_po;
    st.gr_pct = roundPct1(st.sudah_gr, n);
    st.pi_pct = roundPct1(st.sudah_pi, n);
    st.pp_pct = roundPct1(st.sudah_pp, n);
    st.rp_pct = roundPct1(st.sudah_rp, n);

    const pcN = st.pettycash_po;
    st.pettycash_gr_pct = roundPct1(st.pettycash_gr, pcN);
    st.pettycash_pi_pct = roundPct1(st.pettycash_pi, pcN);
    st.pettycash_pp_pct = roundPct1(st.pettycash_pp, pcN);
    st.pettycash_rp_pct = roundPct1(st.pettycash_rp, pcN);
    st.pettycash_of_outlet_pct = roundPct1(
      st.pettycash_nominal,
      outletTotalNominalDateOnly[bName] || 0
    );
    st.pettycash_share_total_pct = roundPct1(
      st.pettycash_nominal,
      totalAllOutletsPettycashNominal
    );
    st.pettycash_bar_pct = roundPct1(st.pettycash_nominal, maxOutletPettycashNominal);
    return st;
  });

  // Terapkan filter Outlet untuk KPI atas & Tabel
  const scopedRecords =
    outletFilter === 'ALL'
      ? periodFiltered
      : periodFiltered.filter(function (it) {
          return it.branch_name === outletFilter;
        });

  let kpiTotalPo = 0;
  let kpiDeletedPo = 0;
  let kpiPoNominal = 0;
  let kpiSudahGr = 0;
  let kpiGrNominal = 0;
  let kpiSudahPi = 0;
  let kpiPiNominal = 0;
  let kpiSudahPp = 0;
  let kpiPpNominal = 0;
  let kpiSudahRp = 0;
  let kpiRpNominal = 0;

  for (let i = 0; i < scopedRecords.length; i++) {
    const it = scopedRecords[i];
    if (it.is_deleted) {
      kpiDeletedPo += 1;
      continue;
    }
    kpiTotalPo += 1;
    kpiPoNominal += it.po_total;
    if (it.has_gr) {
      kpiSudahGr += 1;
      kpiGrNominal += it.po_total;
    }
    if (it.has_pi) {
      kpiSudahPi += 1;
      kpiPiNominal += it.po_total;
    }
    if (it.has_pp) {
      kpiSudahPp += 1;
      kpiPpNominal += it.po_total;
    }
    if (it.has_rp) {
      kpiSudahRp += 1;
      kpiRpNominal += it.po_total;
    }
  }

  // Ringkasan Pettycash (mengikuti filter Outlet aktif & rentang tanggal aktif)
  const scopedDateOnly =
    outletFilter === 'ALL'
      ? dateOnlyFiltered
      : dateOnlyFiltered.filter(function (it) {
          return it.branch_name === outletFilter;
        });

  let pcTotalPo = 0;
  let pcNominal = 0;
  let pcSudahGr = 0;
  let pcGrNominal = 0;
  let pcSudahPi = 0;
  let pcPiNominal = 0;
  let pcSudahPp = 0;
  let pcPpNominal = 0;
  let pcSudahRp = 0;
  let pcRpNominal = 0;
  let scopedAllPoNominal = 0;

  for (let i = 0; i < scopedDateOnly.length; i++) {
    const it = scopedDateOnly[i];
    scopedAllPoNominal += it.po_total;
    if (!it.is_pettycash) continue;
    pcTotalPo += 1;
    pcNominal += it.po_total;
    if (it.has_gr) {
      pcSudahGr += 1;
      pcGrNominal += it.po_total;
    }
    if (it.has_pi) {
      pcSudahPi += 1;
      pcPiNominal += it.po_total;
    }
    if (it.has_pp) {
      pcSudahPp += 1;
      pcPpNominal += it.po_total;
    }
    if (it.has_rp) {
      pcSudahRp += 1;
      pcRpNominal += it.po_total;
    }
  }

  // Cari outlet dengan biaya Pettycash tertinggi ("paling meledak") pada periode ini
  let topPcOutlet = null;
  let activePcOutletsCount = 0;
  for (let i = 0; i < outletProgress.length; i++) {
    const o = outletProgress[i];
    if (o.pettycash_po > 0) {
      activePcOutletsCount += 1;
      if (!topPcOutlet || o.pettycash_nominal > topPcOutlet.pettycash_nominal) {
        topPcOutlet = o;
      }
    }
  }

  // Kelompokkan PO per Supplier khusus untuk View Central (hanya supplier yang ada di periode aktif)
  const supplierProgress = [];
  if (scope === 'central') {
    const supMap = {};
    for (let i = 0; i < scopedDateOnly.length; i++) {
      const rec = scopedDateOnly[i];
      if (rec.is_deleted) continue;
      const sName = rec.supplier_name || '-';
      if (!supMap[sName]) {
        supMap[sName] = {
          supplier_name: sName,
          category: rec.category,
          is_pettycash: rec.is_online_shop,
          is_online_shop: rec.is_online_shop,
          is_pettycash_other: rec.is_pettycash_other,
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
          pp_pct: 0,
          sudah_rp: 0,
          belum_rp: 0,
          rp_pct: 0
        };
      }
      const sp = supMap[sName];
      sp.total_po += 1;
      sp.po_nominal += rec.po_total;
      if (rec.has_gr) sp.sudah_gr += 1;
      else sp.belum_gr += 1;
      if (rec.has_pi) sp.sudah_pi += 1;
      else sp.belum_pi += 1;
      if (rec.has_pp) sp.sudah_pp += 1;
      else sp.belum_pp += 1;
      if (rec.has_rp) sp.sudah_rp += 1;
      else sp.belum_rp += 1;
    }

    const supNames = Object.keys(supMap);
    for (let i = 0; i < supNames.length; i++) {
      const sp = supMap[supNames[i]];
      if (sp.total_po <= 0) continue;
      sp.gr_pct = roundPct1(sp.sudah_gr, sp.total_po);
      sp.pi_pct = roundPct1(sp.sudah_pi, sp.total_po);
      sp.pp_pct = roundPct1(sp.sudah_pp, sp.total_po);
      sp.rp_pct = roundPct1(sp.sudah_rp, sp.total_po);
      supplierProgress.push(sp);
    }

    supplierProgress.sort(function (a, b) {
      return b.po_nominal - a.po_nominal || b.total_po - a.total_po || a.supplier_name.localeCompare(b.supplier_name);
    });
  }

  // Filter status simpel: PO / GR / PI / PP / RP / DELETED + Filter Pettycash
  const tableRecords = scopedRecords.filter(function (it) {
    if (stageFilter === 'ALL') return true;
    if (stageFilter === 'DELETED') return Boolean(it.is_deleted);
    if (stageFilter === 'ACTIVE_ONLY') return !it.is_deleted;
    if (it.is_deleted) return false;
    if (stageFilter === 'PETTYCASH' || stageFilter === 'ONLINE_SHOP') return it.is_online_shop;
    if (stageFilter === 'PETTYCASH_OTHER') return it.is_pettycash_other;
    if (stageFilter === 'REGULAR_ONLY') return !it.is_online_shop && !it.is_pettycash_other;
    if (stageFilter === 'PETTYCASH_ALL') return it.is_online_shop || it.is_pettycash_other;
    if (stageFilter === 'PETTYCASH_BELUM_GR') return it.is_online_shop && !it.has_gr;
    if (stageFilter === 'PETTYCASH_BELUM_PI') return it.is_online_shop && !it.has_pi;
    if (stageFilter === 'PETTYCASH_BELUM_PP') return it.is_online_shop && !it.has_pp;
    if (stageFilter === 'PETTYCASH_BELUM_RP') return it.is_online_shop && !it.has_rp;
    if (stageFilter === 'PETTYCASH_SUDAH_RP') return it.is_online_shop && it.has_rp;
    if (stageFilter === 'SUDAH_GR') return it.has_gr;
    if (stageFilter === 'BELUM_GR') return !it.has_gr;
    if (stageFilter === 'GR_BELUM_PI') return it.has_gr && !it.has_pi;
    if (stageFilter === 'BELUM_GR_PI_RP') return !it.has_gr && !it.has_pi && !it.has_rp;
    if (stageFilter === 'SUDAH_PI') return it.has_pi;
    if (stageFilter === 'BELUM_PI') return !it.has_pi;
    if (stageFilter === 'SUDAH_PP') return it.has_pp;
    if (stageFilter === 'BELUM_PP') return !it.has_pp;
    if (stageFilter === 'SUDAH_RP') return it.has_rp;
    if (stageFilter === 'BELUM_RP') return !it.has_rp;
    return true;
  });

  const logCols = APP_CONFIG.SYNC_HEADERS.length;
  const logLastRow = logSheet.getLastRow();
  const rawLogs =
    logLastRow >= 2 ? logSheet.getRange(2, 1, logLastRow - 1, logCols).getValues() : [];

  const allMappedLogs = rawLogs
    .slice()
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
        sudah_rp: Number(l[10] || 0),
        status: String(l[14] || '-'),
        trigger: String(l[16] || '')
      };
    });

  const syncHistory = allMappedLogs.slice(0, 15);

  // "Update Data Terakhir" = terakhir kali tombol Penarikan Purchase Flow ditekan di dashboard localhost
  const lastButtonSync = allMappedLogs.filter(function (h) {
    return h.trigger === 'DASHBOARD' && h.status !== 'Failed';
  })[0];
  const lastSync = lastButtonSync || (allMappedLogs.length > 0 ? allMappedLogs[0] : null);

  const responsePayload = {
    spreadsheetName: ss.getName(),
    appliedScope: scope,
    appliedPeriod: {
      startDate: startDate,
      endDate: endDate,
      dateField: dateField
    },
    overview: {
      totalAllStored: allRecords.length,
      totalPo: kpiTotalPo,
      deletedPo: kpiDeletedPo,
      poNominal: kpiPoNominal,
      sudahGr: kpiSudahGr,
      belumGr: kpiTotalPo - kpiSudahGr,
      grPct: roundPct1(kpiSudahGr, kpiTotalPo),
      grNominal: kpiGrNominal,
      sudahPi: kpiSudahPi,
      belumPi: kpiTotalPo - kpiSudahPi,
      piPct: roundPct1(kpiSudahPi, kpiTotalPo),
      piNominal: kpiPiNominal,
      sudahPp: kpiSudahPp,
      belumPp: kpiTotalPo - kpiSudahPp,
      ppPct: roundPct1(kpiSudahPp, kpiTotalPo),
      ppNominal: kpiPpNominal,
      sudahRp: kpiSudahRp,
      belumRp: kpiTotalPo - kpiSudahRp,
      rpPct: roundPct1(kpiSudahRp, kpiTotalPo),
      rpNominal: kpiRpNominal,
      pettycash: {
        supplierLabel: 'SHOPEE (TOKO ONLINE)',
        totalPo: pcTotalPo,
        nominal: pcNominal,
        shareOfNominalPct: roundPct1(pcNominal, scopedAllPoNominal),
        shareOfPoPct: roundPct1(pcTotalPo, scopedDateOnly.length),
        sudahGr: pcSudahGr,
        belumGr: pcTotalPo - pcSudahGr,
        grPct: roundPct1(pcSudahGr, pcTotalPo),
        grNominal: pcGrNominal,
        sudahPi: pcSudahPi,
        belumPi: pcTotalPo - pcSudahPi,
        piPct: roundPct1(pcSudahPi, pcTotalPo),
        piNominal: pcPiNominal,
        sudahPp: pcSudahPp,
        belumPp: pcTotalPo - pcSudahPp,
        ppPct: roundPct1(pcSudahPp, pcTotalPo),
        ppNominal: pcPpNominal,
        sudahRp: pcSudahRp,
        belumRp: pcTotalPo - pcSudahRp,
        rpPct: roundPct1(pcSudahRp, pcTotalPo),
        rpNominal: pcRpNominal,
        activeOutletsCount: activePcOutletsCount,
        topOutletName: topPcOutlet ? topPcOutlet.branch_name : '-',
        topOutletNominal: topPcOutlet ? topPcOutlet.pettycash_nominal : 0,
        topOutletPo: topPcOutlet ? topPcOutlet.pettycash_po : 0,
        topOutletSharePct: topPcOutlet ? topPcOutlet.pettycash_share_total_pct : 0
      },
      lastSyncAt: lastSync ? lastSync.finished_at : '-',
      lastSyncStatus: lastSync ? lastSync.status : 'Belum ada data'
    },
    options: {
      outlets: fullOutletList,
      suppliers: Object.keys(supplierSet).sort()
    },
    outletProgress: outletProgress,
    supplierProgress: supplierProgress,
    records: tableRecords,
    syncHistory: syncHistory
  };

  return JSON.parse(JSON.stringify(responsePayload));
}

/**
 * Mengambil data lengkap 1 Outlet/Branch tertentu sesuai periode & filter aktif untuk 1-klik Download Excel.
 */
function getOutletExportData(filters, targetBranch, authToken) {
  const f = Object.assign({}, filters || {}, {
    outlet: String(targetBranch || 'ALL')
  });
  return getDashboardData(f, authToken, false);
}
