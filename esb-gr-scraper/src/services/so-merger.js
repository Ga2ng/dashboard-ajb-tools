const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');

function parseSoNumber(val) {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;

  const str = String(val).trim();
  if (!str) return 0;

  // Format US: 1,445.00 atau -750,750.00
  if (/^-?[\d,]+\.\d+$/.test(str)) {
    const n = Number(str.replace(/,/g, ''));
    return Number.isFinite(n) ? n : 0;
  }
  // Format ID: 1.445,00
  if (/^-?[\d.]+,\d+$/.test(str)) {
    const n = Number(str.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  }

  const fallback = Number(str.replace(/,/g, ''));
  return Number.isFinite(fallback) ? fallback : 0;
}

/**
 * Mengonversi 1 file Excel Stock Opname ESB (misal Export-AJBGADMSYS-Stock Opname #SP....xlsx)
 * menjadi objek JSON lengkap (metadata dokumen + seluruh baris item tanpa ada yang tertinggal).
 */
function parseSingleStockOpnameExcel(input, fallbackMeta = {}) {
  const workbook = Buffer.isBuffer(input)
    ? XLSX.read(input, { type: 'buffer' })
    : XLSX.readFile(input);

  const sheetName = workbook.SheetNames.includes('Report')
    ? 'Report'
    : workbook.SheetNames[0];

  if (!sheetName) {
    throw new Error('File Excel Stock Opname tidak memiliki sheet.');
  }

  const sheet = workbook.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    defval: '',
    raw: false
  });

  const docMeta = {
    opname_number: fallbackMeta.opnameId || '',
    opname_date: fallbackMeta.opnameDate || '',
    branch: fallbackMeta.branch || '',
    location: fallbackMeta.location || '',
    purpose: fallbackMeta.purpose || '',
    status: fallbackMeta.status || '',
    generated_at: '',
    created_by: '',
    created_date: '',
    edited_by: '',
    edited_date: '',
    authorized_by: '',
    authorized_date: '',
    source_file: fallbackMeta.fileName || ''
  };

  let headerRowIdx = -1;
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const r = rows[i];
    const k = String(r[0] || '').trim();
    const v = String(r[1] || '').trim();

    if (/^generated$/i.test(k)) docMeta.generated_at = v;
    else if (/^stock opname number$/i.test(k) && v) docMeta.opname_number = v;
    else if (/^stock opname date$/i.test(k) && v) docMeta.opname_date = v;
    else if (/^branch$/i.test(k) && v) docMeta.branch = v;
    else if (/^location$/i.test(k) && v) docMeta.location = v;
    else if (/^purpose$/i.test(k) && v) docMeta.purpose = v;
    else if (/^status(\s*id)?$/i.test(k) && v) docMeta.status = v;
    else if (/^created by$/i.test(k)) docMeta.created_by = v;
    else if (/^created date$/i.test(k)) docMeta.created_date = v;
    else if (/^edited by$/i.test(k)) docMeta.edited_by = v;
    else if (/^edited date$/i.test(k)) docMeta.edited_date = v;
    else if (/^authorized by$/i.test(k)) docMeta.authorized_by = v;
    else if (/^authorized date$/i.test(k)) docMeta.authorized_date = v;

    const lowerCells = r.map((c) => String(c || '').trim().toLowerCase());
    if (
      lowerCells.includes('product name') &&
      (lowerCells.includes('opname qty') || lowerCells.includes('stock qty'))
    ) {
      headerRowIdx = i;
      break;
    }
  }

  // Fallback jika judul baris 1 mengandung #SP...
  if (!docMeta.opname_number && rows[0]?.[0]) {
    const m = String(rows[0][0]).match(/#(SP[A-Za-z0-9]+)/i);
    if (m) docMeta.opname_number = m[1];
  }

  if (headerRowIdx === -1) {
    throw new Error(
      `Header tabel item Stock Opname (Product Name / Opname Qty) tidak ditemukan pada file ${docMeta.source_file || docMeta.opname_number}`
    );
  }

  const itemHeaders = rows[headerRowIdx].map((h) => String(h || '').trim());
  const colIdx = (name) =>
    itemHeaders.findIndex((h) => h.toLowerCase() === name.toLowerCase());

  const cProduct = colIdx('Product Name');
  const cCode = colIdx('Product Code');
  const cCat = colIdx('Category');
  const cSubCat = colIdx('Sub Category');
  const cUnit = colIdx('Unit');
  const cStockQty = colIdx('Stock Qty');
  const cOpnameQty = colIdx('Opname Qty');
  const cDiffQty = colIdx('Diff. Qty');
  const cValUnit = colIdx('Value per Unit');
  const cValTotal = colIdx('Value Total');

  const items = [];
  const rawItemRows = [];

  for (let rIdx = headerRowIdx + 1; rIdx < rows.length; rIdx++) {
    const r = rows[rIdx];
    if (!r || r.every((cell) => String(cell || '').trim() === '')) {
      continue; // Hanya lewati baris yang 100% kosong semua kolomnya
    }

    const rowSliced = itemHeaders.map((_, idx) =>
      r[idx] !== undefined && r[idx] !== null ? String(r[idx]).trim() : ''
    );
    rawItemRows.push(rowSliced);

    const stockQtyNum = cStockQty >= 0 ? parseSoNumber(r[cStockQty]) : 0;
    const opnameQtyNum = cOpnameQty >= 0 ? parseSoNumber(r[cOpnameQty]) : 0;
    const diffQtyNum = cDiffQty >= 0 ? parseSoNumber(r[cDiffQty]) : 0;
    const valUnitNum = cValUnit >= 0 ? parseSoNumber(r[cValUnit]) : 0;
    const valTotalNum = cValTotal >= 0 ? parseSoNumber(r[cValTotal]) : 0;

    // Simpan juga seluruh kolom ekstra apa adanya jika ESB memiliki kolom tambahan
    const extraCols = {};
    itemHeaders.forEach((h, idx) => {
      if (h) extraCols[h] = rowSliced[idx];
    });

    items.push({
      opname_number: docMeta.opname_number,
      opname_date: docMeta.opname_date,
      branch: docMeta.branch,
      location: docMeta.location,
      purpose: docMeta.purpose,
      status: docMeta.status,
      product_name: cProduct >= 0 ? rowSliced[cProduct] : '',
      product_code: cCode >= 0 ? rowSliced[cCode] : '',
      category: cCat >= 0 ? rowSliced[cCat] : '',
      sub_category: cSubCat >= 0 ? rowSliced[cSubCat] : '',
      unit: cUnit >= 0 ? rowSliced[cUnit] : '',
      stock_qty: stockQtyNum,
      stock_qty_raw: cStockQty >= 0 ? rowSliced[cStockQty] : '',
      opname_qty: opnameQtyNum,
      opname_qty_raw: cOpnameQty >= 0 ? rowSliced[cOpnameQty] : '',
      diff_qty: diffQtyNum,
      diff_qty_raw: cDiffQty >= 0 ? rowSliced[cDiffQty] : '',
      value_per_unit: valUnitNum,
      value_per_unit_raw: cValUnit >= 0 ? rowSliced[cValUnit] : '',
      value_total: valTotalNum,
      value_total_raw: cValTotal >= 0 ? rowSliced[cValTotal] : '',
      created_by: docMeta.created_by,
      created_date: docMeta.created_date,
      authorized_by: docMeta.authorized_by,
      authorized_date: docMeta.authorized_date,
      source_file: docMeta.source_file,
      raw_columns: extraCols
    });
  }

  return {
    docMeta,
    itemHeaders,
    rawItemRows,
    items
  };
}

/**
 * Menggabungkan kumpulan hasil parse Stock Opname menjadi:
 * 1) 1 File Excel Gabungan (.xlsx) berisi:
 *    - Sheet "ALL_RAW_MERGED": seluruh baris dari semua file SO lengkap dengan kolom identitas SO + kolom raw asli
 *    - Sheet "DAFTAR_DOKUMEN_SO": daftar seluruh nomor SP yang diproses (termasuk jika ada SP dengan 0 item)
 * 2) 1 File JSON Lengkap (.json) berisi summary, documents, dan seluruh items.
 */
function buildMergedStockOpnameOutputs({
  runId,
  filterDate,
  filterBranch,
  parsedDocs,
  failedDocs = [],
  outputDir
}) {
  fs.mkdirSync(outputDir, { recursive: true });

  // Kumpulkan union seluruh header kolom item asli agar tidak ada satu pun kolom yang tertinggal
  const masterItemHeaders = [];
  for (const doc of parsedDocs) {
    for (const h of doc.itemHeaders || []) {
      if (h && !masterItemHeaders.includes(h)) {
        masterItemHeaders.push(h);
      }
    }
  }
  if (masterItemHeaders.length === 0) {
    masterItemHeaders.push(
      'Product Name',
      'Product Code',
      'Category',
      'Sub Category',
      'Unit',
      'Stock Qty',
      'Opname Qty',
      'Diff. Qty',
      'Value per Unit',
      'Value Total'
    );
  }

  const numericHeaderSet = new Set([
    'stock qty',
    'opname qty',
    'diff. qty',
    'value per unit',
    'value total'
  ]);

  const mergedHeaderRow = [
    'Stock Opname Number',
    'Stock Opname Date',
    'Branch',
    'Location',
    'Purpose',
    'Status Id',
    'Created By',
    'Created Date',
    'Authorized By',
    'Authorized Date',
    ...masterItemHeaders,
    'Source File'
  ];

  const mergedSheetAoA = [mergedHeaderRow];
  const docSummaryAoA = [
    [
      'No',
      'Stock Opname Number',
      'Stock Opname Date',
      'Branch',
      'Location',
      'Purpose',
      'Status Id',
      'Created By',
      'Created Date',
      'Authorized By',
      'Authorized Date',
      'Item Count',
      'Total Diff Value',
      'Source File'
    ]
  ];

  const allJsonItems = [];
  const allJsonDocs = [];

  parsedDocs.forEach((doc, idx) => {
    const m = doc.docMeta;
    const docDiffTotal = doc.items.reduce((acc, it) => acc + (it.value_total || 0), 0);

    docSummaryAoA.push([
      idx + 1,
      m.opname_number,
      m.opname_date,
      m.branch,
      m.location,
      m.purpose,
      m.status,
      m.created_by,
      m.created_date,
      m.authorized_by,
      m.authorized_date,
      doc.items.length,
      Math.round(docDiffTotal * 100) / 100,
      m.source_file
    ]);

    allJsonDocs.push({
      ...m,
      item_count: doc.items.length,
      total_diff_value: Math.round(docDiffTotal * 100) / 100
    });

    for (const item of doc.items) {
      allJsonItems.push(item);

      const dynamicCells = masterItemHeaders.map((h) => {
        const rawVal = item.raw_columns?.[h] ?? '';
        if (numericHeaderSet.has(h.toLowerCase()) && rawVal !== '') {
          return parseSoNumber(rawVal);
        }
        return rawVal;
      });

      mergedSheetAoA.push([
        m.opname_number,
        m.opname_date,
        m.branch,
        m.location,
        m.purpose,
        m.status,
        m.created_by,
        m.created_date,
        m.authorized_by,
        m.authorized_date,
        ...dynamicCells,
        m.source_file
      ]);
    }
  });

  // Buat Workbook Excel Gabungan
  const wb = XLSX.utils.book_new();
  const wsMerged = XLSX.utils.aoa_to_sheet(mergedSheetAoA);
  const wsDocs = XLSX.utils.aoa_to_sheet(docSummaryAoA);

  XLSX.utils.book_append_sheet(wb, wsMerged, 'ALL_RAW_MERGED');
  XLSX.utils.book_append_sheet(wb, wsDocs, 'DAFTAR_DOKUMEN_SO');

  if (failedDocs.length > 0) {
    const failedAoA = [
      ['Stock Opname Number', 'Detail URL', 'Error Message'],
      ...failedDocs.map((f) => [f.opnameId || '', f.url || '', f.error || ''])
    ];
    const wsFailed = XLSX.utils.aoa_to_sheet(failedAoA);
    XLSX.utils.book_append_sheet(wb, wsFailed, 'FAILED_LOG');
  }

  const cleanBranchSlug = String(filterBranch || 'ALL_BRANCH')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  const cleanDateSlug = String(filterDate || 'DATE').replace(/[^0-9-]/g, '');
  const baseName = `Merged_Stock_Opname_${cleanBranchSlug}_${cleanDateSlug}_${runId}`;

  const excelFileName = `${baseName}.xlsx`;
  const jsonFileName = `${baseName}.json`;
  const excelPath = path.join(outputDir, excelFileName);
  const jsonPath = path.join(outputDir, jsonFileName);

  XLSX.writeFile(wb, excelPath);

  const jsonPayload = {
    run_id: runId,
    generated_at: new Date().toISOString(),
    filter_date: filterDate,
    filter_branch: filterBranch || 'ALL',
    summary: {
      total_documents_merged: parsedDocs.length,
      total_documents_failed: failedDocs.length,
      total_items_merged: allJsonItems.length
    },
    documents: allJsonDocs,
    failed_documents: failedDocs,
    items: allJsonItems
  };

  fs.writeFileSync(jsonPath, JSON.stringify(jsonPayload, null, 2), 'utf8');

  // Simpan manifest ringkas agar daftar histori download tetap ada walau server direstart
  const manifest = {
    runId,
    createdAt: jsonPayload.generated_at,
    filterDate,
    filterBranch: filterBranch || 'ALL',
    totalDocs: parsedDocs.length,
    failedDocs: failedDocs.length,
    totalItems: allJsonItems.length,
    excelFileName,
    jsonFileName,
    excelPath,
    jsonPath
  };
  fs.writeFileSync(
    path.join(outputDir, 'manifest.json'),
    JSON.stringify(manifest, null, 2),
    'utf8'
  );

  return manifest;
}

function listSavedSoRuns(soExportsRoot) {
  if (!fs.existsSync(soExportsRoot)) return [];
  const dirs = fs.readdirSync(soExportsRoot);
  const runs = [];
  for (const d of dirs) {
    const manifestPath = path.join(soExportsRoot, d, 'manifest.json');
    if (fs.existsSync(manifestPath)) {
      try {
        const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        if (fs.existsSync(m.excelPath) && fs.existsSync(m.jsonPath)) {
          runs.push(m);
        }
      } catch (_) {}
    }
  }
  runs.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return runs;
}

module.exports = {
  parseSingleStockOpnameExcel,
  buildMergedStockOpnameOutputs,
  listSavedSoRuns,
  parseSoNumber
};

