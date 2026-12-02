const fs = require('fs');
const path = require('path');
const os = require('os');
const XLSX = require('xlsx');

function parseEsbAmount(val) {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;

  const str = String(val).trim();
  if (!str) return 0;

  // Format US: 1,246,875.00
  if (/^-?[\d,]+\.\d+$/.test(str)) {
    const n = Number(str.replace(/,/g, ''));
    return Number.isFinite(n) ? n : 0;
  }
  // Format ID: 1.246.875,00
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
  // YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    return s.slice(0, 10);
  }
  // DD-MM-YYYY atau DD/MM/YYYY
  const dmy = s.match(/^(\d{2})[-/](\d{2})[-/](\d{4})/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  }
  return s;
}

/**
 * Membaca buffer atau file Excel "Purchase Flow Report" dari ESB ERP
 * dan mengonversinya menjadi struktur siap kirim ke Google Spreadsheet.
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

  // Ekstrak metadata bagian atas (Generated, Period, Branch, Username)
  const metadata = {
    sourceFileName,
    sheetName,
    company: String(rows[1]?.[0] || '').trim(),
    generatedAt: '',
    periodText: '',
    branchFilter: '',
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
    grTotal: idxOf('Goods Receipt Total'),
    invNumber: idxOf('Purchase Invoice Number'),
    invDate: idxOf('Purchase Invoice Date'),
    invTotal: idxOf('Purchase Invoice Total'),
    payNumber: idxOf('Purchase Payment Number'),
    payDate: idxOf('Purchase Payment Date'),
    payTotal: idxOf('Purchase Payment Total'),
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
    const prNum = String(r[col.prNumber] || '').trim();

    // Lewati baris kosong atau baris footer total tanpa nomor dokumen
    if (!poNum && !spNum && !prNum) continue;

    rawDataRows.push(r.slice(0, headerRow.length));

    let docNumber = poNum;
    let docType = 'PO';
    let docDate = normalizeDate(r[col.poDate]);
    let docTotal = parseEsbAmount(r[col.poTotal]);

    if (!poNum && spNum) {
      docNumber = spNum;
      docType = 'SIMPLE_PURCHASE';
      docDate = normalizeDate(r[col.spDate]);
      docTotal = parseEsbAmount(r[col.spTotal]);
    } else if (!poNum && !spNum && prNum) {
      docNumber = prNum;
      docType = 'PR_ONLY';
      docDate = normalizeDate(r[col.prDate]);
      docTotal = 0;
    }

    const key = `${branchName.toUpperCase()}||${docNumber.toUpperCase()}`;
    if (!poMap.has(key)) {
      poMap.set(key, {
        po_number: docNumber,
        doc_type: docType,
        po_date: docDate,
        branch_name: branchName || '-',
        supplier_name: supplierName || '-',
        pr_number: prNum || '',
        pr_date: normalizeDate(r[col.prDate]),
        po_total: docTotal,
        grMap: new Map(),
        invMap: new Map(),
        payMap: new Map(),
        retMap: new Map()
      });
    }

    const entry = poMap.get(key);
    if (docTotal > entry.po_total) entry.po_total = docTotal;
    if (!entry.pr_number && prNum) entry.pr_number = prNum;

    const grNum = String(r[col.grNumber] || '').trim();
    if (grNum && !entry.grMap.has(grNum)) {
      entry.grMap.set(grNum, {
        date: normalizeDate(r[col.grDate]),
        total: parseEsbAmount(r[col.grTotal])
      });
    }

    const invNum = String(r[col.invNumber] || '').trim();
    if (invNum && !entry.invMap.has(invNum)) {
      entry.invMap.set(invNum, {
        date: normalizeDate(r[col.invDate]),
        total: parseEsbAmount(r[col.invTotal])
      });
    }

    const payNum = String(r[col.payNumber] || '').trim();
    if (payNum && !entry.payMap.has(payNum)) {
      entry.payMap.set(payNum, {
        date: normalizeDate(r[col.payDate]),
        total: parseEsbAmount(r[col.payTotal])
      });
    }

    const retNum = String(r[col.retNumber] || '').trim();
    if (retNum && !entry.retMap.has(retNum)) {
      entry.retMap.set(retNum, {
        date: normalizeDate(r[col.retDate]),
        total: parseEsbAmount(r[col.retTotal])
      });
    }
  }

  const records = [];
  let belumGrCount = 0;
  let sudahGrCount = 0;
  let partialGrCount = 0;

  for (const item of poMap.values()) {
    const grNumbers = Array.from(item.grMap.keys());
    const grDates = Array.from(item.grMap.values())
      .map((g) => g.date)
      .filter(Boolean)
      .sort();
    const grTotal = Array.from(item.grMap.values()).reduce((sum, g) => sum + g.total, 0);

    const invNumbers = Array.from(item.invMap.keys());
    const invTotal = Array.from(item.invMap.values()).reduce((sum, v) => sum + v.total, 0);

    const payNumbers = Array.from(item.payMap.keys());
    const payTotal = Array.from(item.payMap.values()).reduce((sum, v) => sum + v.total, 0);

    const retNumbers = Array.from(item.retMap.keys());
    const retTotal = Array.from(item.retMap.values()).reduce((sum, v) => sum + v.total, 0);

    let grStatus = 'BELUM GR';
    if (item.doc_type === 'SIMPLE_PURCHASE') {
      grStatus = 'SIMPLE PURCHASE';
    } else if (item.doc_type === 'PR_ONLY') {
      grStatus = 'BELUM PO';
    } else if (grNumbers.length > 0) {
      if (item.po_total > 0 && grTotal > 0 && grTotal + 1 < item.po_total) {
        grStatus = 'PARTIAL GR';
        partialGrCount += 1;
      } else {
        grStatus = 'SUDAH GR';
        sudahGrCount += 1;
      }
    } else {
      belumGrCount += 1;
    }

    records.push({
      po_number: item.po_number,
      doc_type: item.doc_type,
      po_date: item.po_date,
      branch_name: item.branch_name,
      supplier_name: item.supplier_name,
      pr_number: item.pr_number,
      pr_date: item.pr_date,
      po_total: Math.round(item.po_total * 100) / 100,
      gr_status: grStatus,
      gr_number: grNumbers.join(', '),
      gr_date: grDates[grDates.length - 1] || '',
      gr_total: Math.round(grTotal * 100) / 100,
      selisih_po_gr: Math.round((item.po_total - grTotal) * 100) / 100,
      invoice_number: invNumbers.join(', '),
      invoice_total: Math.round(invTotal * 100) / 100,
      payment_number: payNumbers.join(', '),
      payment_total: Math.round(payTotal * 100) / 100,
      return_number: retNumbers.join(', '),
      return_total: Math.round(retTotal * 100) / 100,
      source_file: sourceFileName
    });
  }

  // Ekstrak periode YYYY-MM-DD dari metadata.periodText jika tersedia ("01-12-2026 - 31-12-2026")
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
      partialGrCount
    }
  };
}

/**
 * Mencari file Purchase Flow Report_*.xlsx paling baru di folder downloads lokal
 * atau folder Downloads pengguna Windows.
 */
function findLatestLocalPurchaseFlowExcel() {
  const candidateDirs = [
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
  parsePurchaseFlowExcel,
  findLatestLocalPurchaseFlowExcel,
  parseEsbAmount,
  normalizeDate
};

