const fs = require('fs');
const path = require('path');
const os = require('os');
const XLSX = require('xlsx');

const KNOWN_16_OUTLETS = [
  'CIAMSO REST AREA',
  'HALAMAN 78',
  'KEDAI CIAMSO BANDUNG',
  'KEDAI CIAMSO BANYUWANGI',
  'KEDAI CIAMSO DHARMAHUSADA',
  'KEDAI CIAMSO JEMBER',
  'KEDAI CIAMSO JEMURSARI',
  'KEDAI CIAMSO JOGJA',
  'KEDAI CIAMSO MALANG',
  'KEDAI CIAMSO PASURUAN',
  'KEDAI CIAMSO TA',
  'KEDAI CIAMSO UNESA',
  'Kapulaga Heritage',
  'ONETWOTHREE COFFEE',
  'OTEWE KOPI',
  'PASAR TERANG by Kedai Ciamso'
];

function parseEsbAmount(val) {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;

  const str = String(val).trim();
  if (!str) return 0;

  if (/^-?[\d,]+\.\d+$/.test(str)) {
    const n = Number(str.replace(/,/g, ''));
    return Number.isFinite(n) ? n : 0;
  }
  if (/^-?[\d.]+,\d+$/.test(str)) {
    const n = Number(str.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  }

  const fallback = Number(str.replace(/,/g, ''));
  return Number.isFinite(fallback) ? fallback : 0;
}

function normalizeDate(val) {
  if (!val) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    return s.slice(0, 10);
  }
  const dmy = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  }
  return s;
}

/**
 * Membaca buffer atau file Excel "Purchase Flow Report" dari ESB ERP
 * dengan alur lurus & simpel: PO -> GR -> PI -> PP -> Release Payment (RP).
 */
function parsePurchaseFlowExcel(input, sourceFileName = 'Purchase Flow Report.xlsx') {
  const workbook = Buffer.isBuffer(input)
    ? XLSX.read(input, { type: 'buffer' })
    : XLSX.readFile(input);

  const sheetName = workbook.SheetNames.includes('Report')
    ? 'Report'
    : workbook.SheetNames[0];

  if (!sheetName) {
    throw new Error('File Excel tidak memiliki sheet yang dapat dibaca.');
  }

  const sheet = workbook.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    defval: '',
    raw: false
  });

  if (rows.length < 5) {
    throw new Error('Isi sheet Excel terlalu pendek / bukan format Purchase Flow Report ESB.');
  }

  const metadata = {
    sourceFileName,
    sheetName,
    company: String(rows[1]?.[0] || '').trim(),
    generatedAt: '',
    periodText: '',
    branchFilter: '',
    supplierFilter: '',
    reportMode: '',
    generatedBy: ''
  };

  let headerRowIdx = -1;
  for (let i = 0; i < Math.min(rows.length, 25); i++) {
    const r = rows[i];
    const col0 = String(r[0] || '').trim();
    const col1 = String(r[1] || '').trim();

    if (/^generated$/i.test(col0)) metadata.generatedAt = col1;
    if (/^period$/i.test(col0)) metadata.periodText = col1;
    if (/^branch$/i.test(col0)) metadata.branchFilter = col1;
    if (/^supplier$/i.test(col0)) metadata.supplierFilter = col1;
    if (/^report mode$/i.test(col0)) metadata.reportMode = col1;
    if (/^generated username$/i.test(col0)) metadata.generatedBy = col1;

    const joined = r.map((c) => String(c || '').trim().toLowerCase());
    if (
      joined.includes('branch name') &&
      joined.includes('purchase number') &&
      joined.includes('goods receipt number')
    ) {
      headerRowIdx = i;
      break;
    }
  }

  if (headerRowIdx === -1) {
    throw new Error(
      'Header "Purchase Flow Report" (Branch Name, Purchase Number, Goods Receipt Number) tidak ditemukan di file Excel.'
    );
  }

  const headerRow = rows[headerRowIdx].map((h) => String(h || '').trim());
  const idxOf = (colName) =>
    headerRow.findIndex((h) => h.toLowerCase() === colName.toLowerCase());

  const col = {
    branch: idxOf('Branch Name'),
    supplier: idxOf('Supplier Name'),
    product: idxOf('Product Name'),
    unit: idxOf('Unit'),
    qty: idxOf('Qty'),
    spNumber: idxOf('Simple Purchase Number'),
    spDate: idxOf('Simple Purchase Date'),
    spTotal: idxOf('Simple Purchase Total'),
    prNumber: idxOf('Purchase Request Number'),
    prDate: idxOf('Purchase Request Date'),
    poNumber: idxOf('Purchase Number'),
    poDate: idxOf('Purchase Date'),
    poTotal: idxOf('Purchase Total'),
    grNumber: idxOf('Goods Receipt Number'),
    grDate: idxOf('Goods Receipt Date'),
    grQty: idxOf('Goods Receipt Qty'),
    grTotal: idxOf('Goods Receipt Total'),
    piNumber: idxOf('Purchase Invoice Number'),
    piDate: idxOf('Purchase Invoice Date'),
    piTotal: idxOf('Purchase Invoice Total'),
    ppNumber: idxOf('Purchase Payment Number'),
    ppDate: idxOf('Purchase Payment Date'),
    ppTotal: idxOf('Purchase Payment Total'),
    rpNumber: idxOf('Release Payment Number'),
    rpDate: idxOf('Release Payment Date'),
    rpTotal: idxOf('Release Payment Total'),
    retNumber: idxOf('Goods Receipt Return Number'),
    retDate: idxOf('Goods Receipt Return Date'),
    retTotal: idxOf('Goods Receipt Return Total')
  };

  const poMap = new Map();
  const rawDataRows = [];

  for (let rIdx = headerRowIdx + 1; rIdx < rows.length; rIdx++) {
    const r = rows[rIdx];
    if (!r || r.length === 0) continue;

    const branchName = String(r[col.branch] || '').trim();
    const supplierName = String(r[col.supplier] || '').trim();
    const poNum = String(r[col.poNumber] || '').trim();
    const spNum = String(r[col.spNumber] || '').trim();

    if (!poNum && !spNum) continue;

    rawDataRows.push(r.slice(0, headerRow.length));

    const docNumber = poNum || spNum;
    const docDate = poNum ? normalizeDate(r[col.poDate]) : normalizeDate(r[col.spDate]);
    const docTotal = poNum ? parseEsbAmount(r[col.poTotal]) : parseEsbAmount(r[col.spTotal]);
    const prNum = String(r[col.prNumber] || '').trim();

    const key = `${branchName.toUpperCase()}||${docNumber.toUpperCase()}`;
    if (!poMap.has(key)) {
      poMap.set(key, {
        po_number: docNumber,
        po_date: docDate,
        branch_name: branchName || '-',
        supplier_name: supplierName || '-',
        pr_number: prNum || '',
        po_total: docTotal,
        grMap: new Map(),
        piMap: new Map(),
        ppMap: new Map(),
        rpMap: new Map(),
        retMap: new Map(),
        lineGroups: new Map()
      });
    }

    const entry = poMap.get(key);
    if (docTotal > entry.po_total) entry.po_total = docTotal;

    // Mode Detail: 1 PO punya banyak baris produk & baris bisa berulang per GR/PI/PP/RP.
    // Catat per-grup dokumen agar total PO & daftar item produk tidak terhitung ganda.
    if (col.product >= 0) {
      const prodName = String(r[col.product] || '').trim();
      const unitStr = col.unit >= 0 ? String(r[col.unit] || '').trim() : '';
      const qtyStr = col.qty >= 0 ? String(r[col.qty] || '').trim() : '';
      const grQtyStr = col.grQty >= 0 ? String(r[col.grQty] || '').trim() : '';
      const grLineTotVal = parseEsbAmount(r[col.grTotal]);
      const lineKey = [prodName, unitStr, qtyStr, docTotal].join('|');
      const sig = [
        String(r[col.grNumber] || '').trim(),
        String(r[col.piNumber] || '').trim(),
        String(r[col.ppNumber] || '').trim(),
        col.rpNumber >= 0 ? String(r[col.rpNumber] || '').trim() : ''
      ].join('|');
      if (!entry.lineGroups.has(sig)) entry.lineGroups.set(sig, new Map());
      const g = entry.lineGroups.get(sig);
      const prev = g.get(lineKey) || {
        count: 0,
        total: docTotal,
        p: prodName,
        u: unitStr,
        q: qtyStr,
        gq: grQtyStr,
        gt: grLineTotVal
      };
      prev.count += 1;
      if (!prev.gq && grQtyStr) prev.gq = grQtyStr;
      if (!prev.gt && grLineTotVal > 0) prev.gt = grLineTotVal;
      g.set(lineKey, prev);
    }
    if (!entry.pr_number && prNum) entry.pr_number = prNum;

    const grNum = String(r[col.grNumber] || '').trim();
    const grLineTotal = parseEsbAmount(r[col.grTotal]);
    if (grNum) {
      if (!entry.grMap.has(grNum)) {
        entry.grMap.set(grNum, {
          date: normalizeDate(r[col.grDate]),
          total: grLineTotal,
          lineGroups: new Map()
        });
      }
      if (col.product >= 0) {
        const gObj = entry.grMap.get(grNum);
        const grDocSig = [
          String(r[col.piNumber] || '').trim(),
          String(r[col.ppNumber] || '').trim(),
          col.rpNumber >= 0 ? String(r[col.rpNumber] || '').trim() : ''
        ].join('|');
        const grLineKey = [
          String(r[col.product] || '').trim(),
          col.unit >= 0 ? String(r[col.unit] || '').trim() : '',
          col.qty >= 0 ? String(r[col.qty] || '').trim() : '',
          grLineTotal
        ].join('|');
        if (!gObj.lineGroups.has(grDocSig)) gObj.lineGroups.set(grDocSig, new Map());
        const gmMap = gObj.lineGroups.get(grDocSig);
        const prev = gmMap.get(grLineKey) || { count: 0, total: grLineTotal };
        prev.count += 1;
        gmMap.set(grLineKey, prev);
      }
    }

    const piNum = String(r[col.piNumber] || '').trim();
    const piLineTotal = parseEsbAmount(r[col.piTotal]);
    if (piNum) {
      if (!entry.piMap.has(piNum)) {
        entry.piMap.set(piNum, {
          date: normalizeDate(r[col.piDate]),
          total: piLineTotal,
          lineGroups: new Map()
        });
      }
      if (col.product >= 0) {
        const pObj = entry.piMap.get(piNum);
        const piDocSig = [
          String(r[col.ppNumber] || '').trim(),
          col.rpNumber >= 0 ? String(r[col.rpNumber] || '').trim() : ''
        ].join('|');
        const piLineKey = [
          String(r[col.product] || '').trim(),
          col.unit >= 0 ? String(r[col.unit] || '').trim() : '',
          col.qty >= 0 ? String(r[col.qty] || '').trim() : '',
          piLineTotal
        ].join('|');
        if (!pObj.lineGroups.has(piDocSig)) pObj.lineGroups.set(piDocSig, new Map());
        const pmMap = pObj.lineGroups.get(piDocSig);
        const prev = pmMap.get(piLineKey) || { count: 0, total: piLineTotal };
        prev.count += 1;
        pmMap.set(piLineKey, prev);
      }
    }

    const ppNum = String(r[col.ppNumber] || '').trim();
    const ppLineTotal = parseEsbAmount(r[col.ppTotal]);
    if (ppNum) {
      if (!entry.ppMap.has(ppNum)) {
        entry.ppMap.set(ppNum, {
          date: normalizeDate(r[col.ppDate]),
          total: ppLineTotal,
          lineGroups: new Map()
        });
      }
      if (col.product >= 0) {
        const ppObj = entry.ppMap.get(ppNum);
        const ppDocSig = col.rpNumber >= 0 ? String(r[col.rpNumber] || '').trim() : '';
        const ppLineKey = [
          String(r[col.product] || '').trim(),
          col.unit >= 0 ? String(r[col.unit] || '').trim() : '',
          col.qty >= 0 ? String(r[col.qty] || '').trim() : '',
          ppLineTotal
        ].join('|');
        if (!ppObj.lineGroups.has(ppDocSig)) ppObj.lineGroups.set(ppDocSig, new Map());
        const ppmMap = ppObj.lineGroups.get(ppDocSig);
        const prev = ppmMap.get(ppLineKey) || { count: 0, total: ppLineTotal };
        prev.count += 1;
        ppmMap.set(ppLineKey, prev);
      }
    }

    const rpNum = col.rpNumber >= 0 ? String(r[col.rpNumber] || '').trim() : '';
    const rpDateVal = col.rpDate >= 0 ? normalizeDate(r[col.rpDate]) : '';
    const rpLineTotal = col.rpTotal >= 0 ? parseEsbAmount(r[col.rpTotal]) : 0;
    const rpKey = rpNum || (rpDateVal ? `DATE:${rpDateVal}` : '');
    if (rpKey) {
      if (!entry.rpMap.has(rpKey)) {
        entry.rpMap.set(rpKey, {
          number: rpNum,
          date: rpDateVal,
          total: rpLineTotal,
          lineGroups: new Map()
        });
      }
      if (col.product >= 0) {
        const rpObj = entry.rpMap.get(rpKey);
        const rpLineKey = [
          String(r[col.product] || '').trim(),
          col.unit >= 0 ? String(r[col.unit] || '').trim() : '',
          col.qty >= 0 ? String(r[col.qty] || '').trim() : '',
          rpLineTotal
        ].join('|');
        if (!rpObj.lineGroups.has('ALL')) rpObj.lineGroups.set('ALL', new Map());
        const rpmMap = rpObj.lineGroups.get('ALL');
        const prev = rpmMap.get(rpLineKey) || { count: 0, total: rpLineTotal };
        prev.count += 1;
        rpmMap.set(rpLineKey, prev);
      }
    }

    const retNum = col.retNumber >= 0 ? String(r[col.retNumber] || '').trim() : '';
    if (retNum && !entry.retMap.has(retNum)) {
      entry.retMap.set(retNum, {
        date: normalizeDate(r[col.retDate]),
        total: parseEsbAmount(r[col.retTotal])
      });
    }
  }

  const records = [];
  const gm = String(metadata.generatedAt || '').match(
    /^(\d{2})-(\d{2})-(\d{4})\s+(\d{2}:\d{2}(?::\d{2})?)/
  );
  const reportAt = gm ? `${gm[3]}-${gm[2]}-${gm[1]} ${gm[4].length === 5 ? gm[4] + ':00' : gm[4]}` : '';
  let sudahGrCount = 0;
  let belumGrCount = 0;
  let sudahPiCount = 0;
  let sudahPpCount = 0;
  let sudahRpCount = 0;

  function sumDeduplicatedLineGroups(lineGroups, fallbackTotal) {
    if (!lineGroups || lineGroups.size === 0) return fallbackTotal || 0;
    const mult = new Map();
    for (const g of lineGroups.values()) {
      for (const [lk, v] of g.entries()) {
        const cur = mult.get(lk);
        if (!cur || v.count > cur.count) mult.set(lk, { count: v.count, total: v.total });
      }
    }
    let sum = 0;
    for (const v of mult.values()) sum += v.total * v.count;
    return sum > 0 ? sum : fallbackTotal || 0;
  }

  function extractDeduplicatedItems(lineGroups) {
    if (!lineGroups || lineGroups.size === 0) return [];
    const mult = new Map();
    for (const g of lineGroups.values()) {
      for (const [lk, v] of g.entries()) {
        const cur = mult.get(lk);
        if (!cur || v.count > cur.count) {
          mult.set(lk, { ...v });
        } else {
          if (!cur.gq && v.gq) cur.gq = v.gq;
          if (!cur.gt && v.gt > 0) cur.gt = v.gt;
        }
      }
    }
    const items = [];
    for (const v of mult.values()) {
      const repeat = Math.max(1, v.count || 1);
      for (let k = 0; k < repeat; k++) {
        items.push({
          p: v.p || '-',
          u: v.u || '',
          q: v.q || '',
          t: Math.round((v.total || 0) * 100) / 100,
          gq: v.gq || '',
          gt: Math.round((v.gt || 0) * 100) / 100
        });
      }
    }
    return items;
  }

  for (const item of poMap.values()) {
    let poItems = [];
    if (item.lineGroups.size > 0) {
      const sumLines = sumDeduplicatedLineGroups(item.lineGroups, item.po_total);
      if (sumLines > 0) item.po_total = sumLines;
      poItems = extractDeduplicatedItems(item.lineGroups);
    }
    let itemsJson = poItems.length > 0 ? JSON.stringify(poItems) : '';
    if (itemsJson.length > 45000) {
      itemsJson = JSON.stringify(poItems.slice(0, 250));
    }

    const grNumbers = Array.from(item.grMap.keys());
    const grDates = Array.from(item.grMap.values()).map((x) => x.date).filter(Boolean).sort();
    const grTotal = Array.from(item.grMap.values()).reduce(
      (s, x) => s + sumDeduplicatedLineGroups(x.lineGroups, x.total),
      0
    );

    const piNumbers = Array.from(item.piMap.keys());
    const piDates = Array.from(item.piMap.values()).map((x) => x.date).filter(Boolean).sort();
    const piTotal = Array.from(item.piMap.values()).reduce(
      (s, x) => s + sumDeduplicatedLineGroups(x.lineGroups, x.total),
      0
    );

    const ppNumbers = Array.from(item.ppMap.keys());
    const ppDates = Array.from(item.ppMap.values()).map((x) => x.date).filter(Boolean).sort();
    const ppTotal = Array.from(item.ppMap.values()).reduce(
      (s, x) => s + sumDeduplicatedLineGroups(x.lineGroups, x.total),
      0
    );

    const rpValues = Array.from(item.rpMap.values());
    const rpNumbers = rpValues.map((x) => x.number).filter(Boolean);
    const rpDates = rpValues.map((x) => x.date).filter(Boolean).sort();
    const rpTotal = rpValues.reduce(
      (s, x) => s + sumDeduplicatedLineGroups(x.lineGroups, x.total),
      0
    );

    const retNumbers = Array.from(item.retMap.keys());
    const retTotal = Array.from(item.retMap.values()).reduce((s, x) => s + x.total, 0);

    const hasGr = grNumbers.length > 0;
    const hasPi = piNumbers.length > 0;
    const hasPp = ppNumbers.length > 0;
    const hasRp = rpValues.length > 0;

    if (hasGr) sudahGrCount += 1;
    else belumGrCount += 1;

    if (hasPi) sudahPiCount += 1;
    if (hasPp) sudahPpCount += 1;
    if (hasRp) sudahRpCount += 1;

    let flowStage = 'PO';
    if (hasRp) flowStage = 'RP';
    else if (hasPp) flowStage = 'PP';
    else if (hasPi) flowStage = 'PI';
    else if (hasGr) flowStage = 'GR';

    records.push({
      po_number: item.po_number,
      po_date: item.po_date,
      branch_name: item.branch_name,
      supplier_name: item.supplier_name,
      pr_number: item.pr_number,
      po_total: Math.round(item.po_total * 100) / 100,
      flow_stage: flowStage,
      is_gr: hasGr ? 'SUDAH' : 'BELUM',
      gr_number: grNumbers.join(', '),
      gr_date: grDates[grDates.length - 1] || '',
      gr_total: Math.round(grTotal * 100) / 100,
      is_pi: hasPi ? 'SUDAH' : 'BELUM',
      pi_number: piNumbers.join(', '),
      pi_date: piDates[piDates.length - 1] || '',
      pi_total: Math.round(piTotal * 100) / 100,
      is_pp: hasPp ? 'SUDAH' : 'BELUM',
      pp_number: ppNumbers.join(', '),
      pp_date: ppDates[ppDates.length - 1] || '',
      pp_total: Math.round(ppTotal * 100) / 100,
      is_rp: hasRp ? 'SUDAH' : 'BELUM',
      rp_number: rpNumbers.join(', '),
      rp_date: rpDates[rpDates.length - 1] || '',
      rp_total: Math.round(rpTotal * 100) / 100,
      return_number: retNumbers.join(', '),
      return_total: Math.round(retTotal * 100) / 100,
      report_at: reportAt,
      source_file: sourceFileName,
      items_json: itemsJson
    });
  }

  let parsedStart = '';
  let parsedEnd = '';
  const periodMatch = metadata.periodText.match(
    /(\d{2}-\d{2}-\d{4})\s*-\s*(\d{2}-\d{2}-\d{4})/
  );
  if (periodMatch) {
    parsedStart = normalizeDate(periodMatch[1]);
    parsedEnd = normalizeDate(periodMatch[2]);
  }

  return {
    metadata: {
      ...metadata,
      periodStart: parsedStart,
      periodEnd: parsedEnd
    },
    headers: headerRow,
    rawRows: rawDataRows,
    records,
    stats: {
      rawRowCount: rawDataRows.length,
      uniquePoCount: records.length,
      belumGrCount,
      sudahGrCount,
      sudahPiCount,
      sudahPpCount,
      sudahRpCount
    }
  };
}

function findLatestLocalPurchaseFlowExcel(profile = 'outlet') {
  const isCentral = String(profile || '').toLowerCase() === 'central';
  const candidateDirs = isCentral
    ? [path.resolve(__dirname, '../../data/downloads-central')]
    : [
        path.resolve(__dirname, '../../data/downloads'),
        path.join(os.homedir(), 'Downloads')
      ];

  const matches = [];
  for (const dir of candidateDirs) {
    if (!fs.existsSync(dir)) continue;
    const entries = fs.readdirSync(dir);
    for (const name of entries) {
      if (/purchase\s*flow\s*report.*\.xlsx$/i.test(name) && !name.startsWith('~$')) {
        const fullPath = path.join(dir, name);
        const stat = fs.statSync(fullPath);
        matches.push({ name, fullPath, mtimeMs: stat.mtimeMs, sizeBytes: stat.size });
      }
    }
  }

  matches.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return matches[0] || null;
}

module.exports = {
  KNOWN_16_OUTLETS,
  parsePurchaseFlowExcel,
  findLatestLocalPurchaseFlowExcel,
  parseEsbAmount,
  normalizeDate
};
