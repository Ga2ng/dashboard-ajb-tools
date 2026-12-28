const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const { evaluateSessionState, getPurchasePaymentUrl } = require('../browser/connect');

const PP_LOGS_DIR = path.resolve(__dirname, '../../data/pp-logs');

const ID_MONTHS_SHORT = [
  'JAN', 'FEB', 'MAR', 'APR', 'MEI', 'JUN',
  'JUL', 'AGU', 'SEP', 'OKT', 'NOV', 'DES'
];

function parseAmountNum(val) {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? Math.round(val) : 0;
  let s = String(val).replace(/Rp\.?/gi, '').replace(/\s+/g, '').trim();
  if (!s) return 0;
  if (s.includes(',') && s.includes('.')) {
    if (s.lastIndexOf('.') > s.lastIndexOf(',')) {
      const n = Number(s.replace(/,/g, ''));
      return Number.isFinite(n) ? Math.round(n) : 0;
    }
    const n = Number(s.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(n) ? Math.round(n) : 0;
  }
  if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) {
    const n = Number(s.replace(/\./g, ''));
    return Number.isFinite(n) ? Math.round(n) : 0;
  }
  if (/^-?\d{1,3}(,\d{3})+$/.test(s)) {
    const n = Number(s.replace(/,/g, ''));
    return Number.isFinite(n) ? Math.round(n) : 0;
  }
  const n = Number(s.replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? Math.round(n) : 0;
}

function normalizeGrCode(gr) {
  return String(gr || '').trim().toUpperCase().replace(/\s+/g, '');
}

function splitGrNumbers(raw) {
  return String(raw || '')
    .split(/[,;\n\r/]+/)
    .map((s) => normalizeGrCode(s))
    .filter((s) => s.length >= 6);
}

function detectTaxType(rawTax, sourceSheet, fileName, rows) {
  const combined = `${rawTax || ''} ${sourceSheet || ''} ${fileName || ''}`.toUpperCase();
  if (/NON[\s_-]*PPN|\bNON\s+(AJB|CIB)\b/.test(combined)) return 'NON_PPN';
  if (/\bPPN\b/.test(combined)) return 'PPN';
  if (Array.isArray(rows) && rows.some((r) => parseAmountNum(r.ppn) > 0)) {
    return 'PPN';
  }
  return 'NON_PPN';
}

function detectEntityCode(rawEntity, sourceSheet, fileName, rows) {
  const combined = `${sourceSheet || ''} ${rawEntity || ''} ${fileName || ''}`.toUpperCase();
  if (/\bCIB\b|CITRA\s+INDAH|CIBUBUR/.test(combined)) return 'CIB';
  if (/\bAJB\b|ANARA\s+JAYA\s+BOGA/.test(combined)) return 'AJB';
  if (Array.isArray(rows)) {
    for (const r of rows) {
      const o = String(r.outlet || '').toUpperCase();
      if (o.includes('CIB')) return 'CIB';
      if (o.includes('AJB')) return 'AJB';
    }
  }
  return 'AJB';
}

/**
 * Rules Bank Account ESB Purchase Payment:
 * - ALL NON PPN -> 1 1 02 01 - BCACENTRAL
 * - PPN AJB     -> 1 1 02 02 - BCA AJB CENTRAL
 * - PPN CIB     -> 1 1 02 04 - BCA CIB CENTRAL
 */
function resolveBankAccountRule(taxType, entityCode) {
  const tax = String(taxType || 'NON_PPN').toUpperCase().includes('NON') ? 'NON_PPN' : 'PPN';
  const ent = String(entityCode || 'AJB').toUpperCase().includes('CIB') ? 'CIB' : 'AJB';
  if (tax === 'NON_PPN') return '1 1 02 01 - BCACENTRAL';
  if (ent === 'CIB') return '1 1 02 04 - BCA CIB CENTRAL';
  return '1 1 02 02 - BCA AJB CENTRAL';
}

/**
 * Template Additional Information:
 * "PR 15 DES 2026 ( NON PPN CIB PUTRI )"
 */
function buildAdditionalInfo({ paymentDateYmd, taxType, entityCode, prepareBy }) {
  let dateLabel = 'DD BULAN YYYY';
  if (paymentDateYmd && /^\d{4}-\d{2}-\d{2}$/.test(paymentDateYmd)) {
    const [y, m, d] = paymentDateYmd.split('-');
    const monIdx = Math.max(0, Math.min(11, Number(m) - 1));
    dateLabel = `${Number(d)} ${ID_MONTHS_SHORT[monIdx]} ${y}`;
  }
  const taxLabel = String(taxType || 'NON_PPN').toUpperCase().includes('NON') ? 'NON PPN' : 'PPN';
  const entLabel = String(entityCode || 'AJB').toUpperCase().includes('CIB') ? 'CIB' : 'AJB';
  const prepLabel = String(prepareBy || 'PUTRI').trim().toUpperCase() || 'PUTRI';
  return `PR ${dateLabel} ( ${taxLabel} ${entLabel} ${prepLabel} )`;
}

function formatYmdToDmy(ymd) {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '';
  const [y, m, d] = ymd.split('-');
  return `${d}-${m}-${y}`;
}

function pickCol(obj, candidates) {
  if (!obj || typeof obj !== 'object') return undefined;
  const keys = Object.keys(obj);
  for (const c of candidates) {
    if (obj[c] !== undefined && obj[c] !== null && obj[c] !== '') return obj[c];
    const found = keys.find((k) => k.toLowerCase().replace(/[^a-z0-9]/g, '') === c.toLowerCase().replace(/[^a-z0-9]/g, ''));
    if (found && obj[found] !== undefined && obj[found] !== null && obj[found] !== '') return obj[found];
  }
  return undefined;
}

/**
 * Parse upload JSON atau Excel (.xlsx/.xls) untuk Purchase Payment.
 */
function parsePurchasePaymentUpload({ fileName = 'pp-upload.json', jsonContent = null, excelBase64 = null }) {
  let rawRows = [];
  let meta = {
    entity: '',
    taxType: '',
    noPr: '',
    prepareBy: '',
    sourceSheet: '',
    exportedAt: ''
  };

  if (excelBase64) {
    const buf = Buffer.from(String(excelBase64).replace(/^data:[^;]+;base64,/, ''), 'base64');
    const wb = XLSX.read(buf, { type: 'buffer' });
    const firstSheetName = wb.SheetNames[0];
    if (!firstSheetName) throw new Error('File Excel kosong (tidak ada sheet).');
    meta.sourceSheet = firstSheetName;
    const sheet = wb.Sheets[firstSheetName];
    const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });

    // Cari baris header (yang mengandung GR / Good Receive / Supplier)
    let headerRowIdx = -1;
    for (let r = 0; r < Math.min(matrix.length, 25); r++) {
      const joined = (matrix[r] || []).map((c) => String(c || '').toUpperCase()).join(' | ');
      if (joined.includes('GOOD RECEIVE') || joined.includes('NO GR') || joined.includes('NO_GOOD_RECEIVE') || joined.includes('SUPPLIER')) {
        headerRowIdx = r;
        break;
      }
      if (joined.includes('PREPARE') && !meta.prepareBy) {
        const mPrep = joined.match(/PREPARE\s*BY\s*[:|]?\s*([A-Z0-9 .]+)/);
        if (mPrep) meta.prepareBy = mPrep[1].trim();
      }
    }

    if (headerRowIdx < 0) {
      rawRows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
    } else {
      const headers = (matrix[headerRowIdx] || []).map((h, i) => String(h || `col_${i}`).trim());
      for (let r = headerRowIdx + 1; r < matrix.length; r++) {
        const rowArr = matrix[r] || [];
        const obj = {};
        headers.forEach((h, idx) => {
          obj[h] = rowArr[idx];
        });
        rawRows.push(obj);
      }
    }
  } else if (jsonContent !== null && jsonContent !== undefined) {
    const parsed = typeof jsonContent === 'string' ? JSON.parse(jsonContent) : jsonContent;
    if (Array.isArray(parsed)) {
      rawRows = parsed;
    } else if (parsed && typeof parsed === 'object') {
      meta.entity = String(parsed.entity || '').trim();
      meta.taxType = String(parsed.taxType || '').trim();
      meta.noPr = String(parsed.noPr || '').trim();
      meta.prepareBy = String(parsed.prepareBy || '').trim();
      meta.sourceSheet = String(parsed.sourceSheet || '').trim();
      meta.exportedAt = String(parsed.exportedAt || '').trim();
      rawRows = Array.isArray(parsed.data)
        ? parsed.data
        : Array.isArray(parsed.rows)
        ? parsed.rows
        : Array.isArray(parsed.items)
        ? parsed.items
        : [];
    } else {
      throw new Error('Format JSON Purchase Payment tidak valid.');
    }
  } else {
    throw new Error('Tidak ada file JSON atau Excel yang diupload.');
  }

  const normalizedRows = [];
  let lastSupplier = '';
  for (let i = 0; i < rawRows.length; i++) {
    const r = rawRows[i];
    if (!r || typeof r !== 'object') continue;
    const grRaw = pickCol(r, [
      'no_good_receive',
      'noGoodReceive',
      'gr_number',
      'grNumber',
      'no_gr',
      'NO GOOD RECEIVE',
      'NO GR',
      'GR'
    ]);
    const grNumber = normalizeGrCode(grRaw);
    if (!grNumber || !/^GR\d+/i.test(grNumber)) continue;

    const supRaw = String(
      pickCol(r, ['supplier_vendor', 'supplierVendor', 'supplier_name', 'supplierName', 'supplier', 'vendor', 'SUPPLIER / VENDOR', 'SUPPLIER']) || ''
    ).trim();
    if (supRaw) lastSupplier = supRaw;

    const amountAfterTax = parseAmountNum(
      pickCol(r, ['amount_after_tax', 'amountAfterTax', 'total', 'amount', 'grand_total', 'AMOUNT AFTER TAX', 'TOTAL'])
    );
    const amountBeforeTax = parseAmountNum(
      pickCol(r, ['amount_before_tax', 'amountBeforeTax', 'dpp', 'AMOUNT BEFORE TAX'])
    );
    const ppn = parseAmountNum(pickCol(r, ['ppn', 'tax', 'PPN']));

    normalizedRows.push({
      no: Number(pickCol(r, ['no', 'NO']) || normalizedRows.length + 1),
      tanggalTerima: String(pickCol(r, ['tanggal_terima', 'tanggalTerima', 'gr_date', 'TANGGAL TERIMA']) || '').trim(),
      grNumber,
      nomorInvoice: String(pickCol(r, ['nomor_invoice', 'nomorInvoice', 'invoice_no', 'NOMOR INVOICE']) || '').trim(),
      items: String(pickCol(r, ['items', 'item', 'ITEMS', 'KETERANGAN']) || '').trim(),
      outlet: String(pickCol(r, ['outlet', 'branch', 'OUTLET']) || '').trim(),
      amountBeforeTax: amountBeforeTax || amountAfterTax,
      ppn,
      amountAfterTax: amountAfterTax || amountBeforeTax + ppn,
      subtotalJson: pickCol(r, ['subtotal', 'SUBTOTAL']) !== undefined ? parseAmountNum(pickCol(r, ['subtotal', 'SUBTOTAL'])) : null,
      supplierVendor: supRaw || lastSupplier || 'UNKNOWN SUPPLIER',
      noRekBca: String(pickCol(r, ['no_rek_bca', 'noRekBca', 'NO REK BCA', 'REKENING']) || '').trim(),
      anAccount: String(pickCol(r, ['an_account', 'anAccount', 'A/N']) || '').trim()
    });
  }

  if (normalizedRows.length === 0) {
    throw new Error('Tidak ditemukan baris dengan No Good Receive (GR...) yang valid pada file yang diupload.');
  }

  const taxType = detectTaxType(meta.taxType, meta.sourceSheet, fileName, normalizedRows);
  const entityCode = detectEntityCode(meta.entity, meta.sourceSheet, fileName, normalizedRows);
  const prepareBy = meta.prepareBy || 'PUTRI';
  const defaultBankAccount = resolveBankAccountRule(taxType, entityCode);

  return {
    fileName,
    metadata: {
      ...meta,
      taxType,
      entityCode,
      prepareBy,
      defaultBankAccount
    },
    totalRows: normalizedRows.length,
    rows: normalizedRows
  };
}

/**
 * Bandingkan semua GR upload dengan DB_AJB_DASHBOARD (CENTRAL_PO_FLOW_DATA + PO_FLOW_DATA)
 * lalu kelompokkan per Supplier + hitung analisa subtotal.
 */
function matchAndGroupWithDb({
  parsedUpload,
  dbRecordsCentral = [],
  dbRecordsOutlet = [],
  profile = 'central',
  paymentDateYmd = '',
  overrideTaxType = '',
  overrideEntityCode = '',
  overridePrepareBy = '',
  overrideBankAccount = '',
  overrideAdditionalInfo = ''
}) {
  // Index semua record DB berdasarkan GR_NUMBER (prioritaskan scope sesuai profile aktif)
  const grIndex = new Map();
  const orderedSources =
    profile === 'outlet'
      ? [
          { scope: 'outlet', records: dbRecordsOutlet },
          { scope: 'central', records: dbRecordsCentral }
        ]
      : [
          { scope: 'central', records: dbRecordsCentral },
          { scope: 'outlet', records: dbRecordsOutlet }
        ];

  for (const src of orderedSources) {
    for (const rec of src.records || []) {
      const grList = splitGrNumbers(rec.gr_number);
      for (const grCode of grList) {
        if (!grIndex.has(grCode)) {
          grIndex.set(grCode, { ...rec, _sourceScope: src.scope });
        }
      }
    }
  }

  const taxType = overrideTaxType || parsedUpload.metadata.taxType || 'NON_PPN';
  const entityCode = overrideEntityCode || parsedUpload.metadata.entityCode || 'AJB';
  const prepareBy = overridePrepareBy || parsedUpload.metadata.prepareBy || 'PUTRI';
  const bankAccount = overrideBankAccount || resolveBankAccountRule(taxType, entityCode);
  const additionalInfo =
    overrideAdditionalInfo ||
    buildAdditionalInfo({ paymentDateYmd, taxType, entityCode, prepareBy });

  const supplierMap = new Map();
  const stats = {
    totalRows: parsedUpload.rows.length,
    readyCount: 0,
    alreadyPpCount: 0,
    noPiCount: 0,
    notInDbCount: 0,
    totalExcelAmount: 0,
    totalDbPiAmount: 0
  };

  for (const row of parsedUpload.rows) {
    const dbRec = grIndex.get(row.grNumber) || null;
    let matchStatus = 'NOT_IN_DB';
    let piNumber = '';
    let ppNumber = '';
    let poNumber = '';
    let dbSupplier = '';
    let dbPiTotal = 0;
    let dbGrTotal = 0;
    let sourceScope = '';

    if (dbRec) {
      sourceScope = dbRec._sourceScope;
      poNumber = String(dbRec.po_number || '').trim();
      dbSupplier = String(dbRec.supplier_name || '').trim();
      piNumber = String(dbRec.pi_number || '').trim();
      ppNumber = String(dbRec.pp_number || '').trim();
      dbPiTotal = Math.round(Number(dbRec.pi_total || 0));
      dbGrTotal = Math.round(Number(dbRec.gr_total || 0));

      if (ppNumber || dbRec.has_pp) {
        matchStatus = 'ALREADY_PP';
        stats.alreadyPpCount += 1;
      } else if (piNumber || dbRec.has_pi) {
        matchStatus = 'READY_PI';
        stats.readyCount += 1;
      } else {
        matchStatus = 'NO_PI_YET';
        stats.noPiCount += 1;
      }
    } else {
      stats.notInDbCount += 1;
    }

    const effectiveSupplier = dbSupplier || row.supplierVendor;
    const supKey = effectiveSupplier.toUpperCase().replace(/\s+/g, ' ').trim();

    if (!supplierMap.has(supKey)) {
      supplierMap.set(supKey, {
        supplierKey: supKey,
        supplierName: effectiveSupplier,
        vendorNameJson: row.supplierVendor,
        noRekBca: row.noRekBca,
        anAccount: row.anAccount,
        bankAccount,
        additionalInfo,
        items: [],
        readyPiNumbers: [],
        _piSet: new Set(),
        excelSubtotal: 0,
        dbPiSubtotal: 0,
        subtotalDiff: 0,
        subtotalMatch: false,
        totalGrCount: 0,
        readyCount: 0,
        alreadyPpCount: 0,
        noPiCount: 0,
        notInDbCount: 0
      });
    }

    const grp = supplierMap.get(supKey);
    grp.totalGrCount += 1;
    grp.excelSubtotal += row.amountAfterTax;
    stats.totalExcelAmount += row.amountAfterTax;

    if (matchStatus === 'READY_PI') {
      grp.readyCount += 1;
      if (piNumber && !grp._piSet.has(piNumber)) {
        grp._piSet.add(piNumber);
        grp.readyPiNumbers.push(piNumber);
        // Tambahkan pi_total hanya 1x per PI unik agar tidak double-sum jika 1 PI punya >1 GR
        grp.dbPiSubtotal += dbPiTotal;
        stats.totalDbPiAmount += dbPiTotal;
      }
    } else if (matchStatus === 'ALREADY_PP') {
      grp.alreadyPpCount += 1;
    } else if (matchStatus === 'NO_PI_YET') {
      grp.noPiCount += 1;
    } else {
      grp.notInDbCount += 1;
    }

    grp.items.push({
      no: row.no,
      grNumber: row.grNumber,
      poNumber,
      piNumber,
      ppNumber,
      nomorInvoice: row.nomorInvoice,
      items: row.items,
      excelAmount: row.amountAfterTax,
      dbPiTotal,
      dbGrTotal,
      diffAmount: row.amountAfterTax - (dbPiTotal || dbGrTotal),
      matchStatus,
      sourceScope
    });
  }

  const supplierGroups = Array.from(supplierMap.values()).map((g) => {
    delete g._piSet;
    g.subtotalDiff = g.excelSubtotal - g.dbPiSubtotal;
    g.subtotalMatch = g.readyCount > 0 && Math.abs(g.subtotalDiff) <= 1;
    return g;
  });

  return {
    config: {
      taxType,
      entityCode,
      prepareBy,
      bankAccount,
      additionalInfo,
      paymentDateYmd
    },
    stats: {
      ...stats,
      totalSuppliers: supplierGroups.length,
      readySuppliers: supplierGroups.filter((g) => g.readyPiNumbers.length > 0).length
    },
    supplierGroups
  };
}

function generatePpRunId() {
  const now = new Date();
  const ymd = now.toISOString().slice(0, 10).replace(/-/g, '');
  const hms = now.toTimeString().slice(0, 8).replace(/:/g, '');
  return `PP-${ymd}-${hms}`;
}

function toCsvCell(val) {
  const s = String(val === null || val === undefined ? '' : val);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function savePpRunArtifacts(runData) {
  const runDir = path.join(PP_LOGS_DIR, runData.runId);
  fs.mkdirSync(runDir, { recursive: true });

  const jsonFileName = `Log_PurchasePayment_${runData.runId}.json`;
  const csvFileName = `Audit_PurchasePayment_${runData.runId}.csv`;
  const jsonPath = path.join(runDir, jsonFileName);
  const csvPath = path.join(runDir, csvFileName);
  const manifestPath = path.join(runDir, 'manifest.json');

  fs.writeFileSync(jsonPath, JSON.stringify(runData, null, 2), 'utf8');

  const header = [
    'Supplier',
    'Status',
    'PI_References',
    'GR_Count',
    'Excel_Subtotal',
    'DB_PI_Subtotal',
    'ESB_Form_Subtotal',
    'Subtotal_Match',
    'Bank_Account',
    'Payment_Date',
    'Additional_Info',
    'Message'
  ];
  const lines = [header.join(',')];
  for (const s of runData.suppliers || []) {
    lines.push(
      [
        s.supplierName,
        s.status,
        (s.piNumbers || []).join(' ; '),
        s.grCount || 0,
        s.excelSubtotal || 0,
        s.dbPiSubtotal || 0,
        s.esbSubtotal ?? '',
        s.subtotalMatch ? 'COCOK' : 'BEDA',
        s.bankAccount || '',
        runData.paymentDateYmd || '',
        s.additionalInfo || '',
        s.message || ''
      ]
        .map(toCsvCell)
        .join(',')
    );
  }
  fs.writeFileSync(csvPath, '\uFEFF' + lines.join('\r\n'), 'utf8');

  const manifest = {
    runId: runData.runId,
    createdAt: runData.startedAt,
    finishedAt: runData.finishedAt,
    profile: runData.profile,
    dryRun: runData.dryRun,
    stopBeforeSave: runData.stopBeforeSave,
    stoppedByUser: Boolean(runData.stoppedByUser),
    sourceFileName: runData.sourceFileName,
    paymentDateYmd: runData.paymentDateYmd,
    bankAccount: runData.bankAccount,
    additionalInfo: runData.additionalInfo,
    totalSuppliers: runData.summary.totalSuppliers,
    savedSuppliers: runData.summary.savedSuppliers,
    failedSuppliers: runData.summary.failedSuppliers,
    skippedSuppliers: runData.summary.skippedSuppliers,
    jsonFileName,
    jsonPath,
    csvFileName,
    csvPath
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  return manifest;
}

function listSavedPpRuns() {
  if (!fs.existsSync(PP_LOGS_DIR)) return [];
  const dirs = fs
    .readdirSync(PP_LOGS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);
  const runs = [];
  for (const d of dirs) {
    const mp = path.join(PP_LOGS_DIR, d, 'manifest.json');
    if (!fs.existsSync(mp)) continue;
    try {
      runs.push(JSON.parse(fs.readFileSync(mp, 'utf8')));
    } catch (_) {}
  }
  runs.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  return runs.slice(0, 30);
}

/**
 * Mengisi 1 Form Create Purchase Payment di ESB (/purchase-payment/create) untuk 1 Supplier.
 */
async function fillCreatePurchasePaymentForm(createPage, { group, paymentDateYmd, abortOnSubtotalMismatch, stopBeforeSave }) {
  const dmyDate = formatYmdToDmy(paymentDateYmd);

  // 1. Isi Purchase Payment Date (Krajee DateControl: disp=DD-MM-YYYY & hidden=YYYY-MM-DD)
  if (dmyDate) {
    const dispLoc = createPage.locator('#trpurchasepaymentheadform-purchasepaymentdate-disp').first();
    if ((await dispLoc.count()) > 0 && (await dispLoc.isVisible().catch(() => false))) {
      await dispLoc.click({ clickCount: 3 }).catch(() => {});
      await dispLoc.fill(dmyDate).catch(() => {});
      await dispLoc.press('Tab').catch(() => {});
    }

    await createPage.evaluate(
      ({ dmy, ymd }) => {
        const disp = document.querySelector('#trpurchasepaymentheadform-purchasepaymentdate-disp');
        const hidden = document.querySelector('#trpurchasepaymentheadform-purchasepaymentdate');
        const kvWrap = document.querySelector('#trpurchasepaymentheadform-purchasepaymentdate-disp-kvdate');

        if (disp) {
          disp.removeAttribute('readonly');
          disp.value = dmy;
          disp.dispatchEvent(new Event('input', { bubbles: true }));
          disp.dispatchEvent(new Event('change', { bubbles: true }));
          disp.dispatchEvent(new Event('blur', { bubbles: true }));
        }
        if (hidden) {
          hidden.value = ymd;
          hidden.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (window.jQuery) {
          try {
            if (kvWrap && window.jQuery(kvWrap).kvDatepicker) {
              window.jQuery(kvWrap).kvDatepicker('update', dmy);
            } else if (disp && window.jQuery(disp).kvDatepicker) {
              window.jQuery(disp).kvDatepicker('update', dmy);
            }
          } catch (_) {}
          try {
            if (disp) window.jQuery(disp).val(dmy).trigger('change').trigger('blur');
            if (hidden) window.jQuery(hidden).val(ymd).trigger('change');
          } catch (_) {}
        }
      },
      { dmy: dmyDate, ymd: paymentDateYmd }
    );
    await createPage.waitForTimeout(450);
  }

  // 2. Pilih Supplier via #supplierNameHead (WAJIB pakai nama supplier system dari DB_AJB_DASHBOARD!)
  const supInput = createPage.locator('#supplierNameHead').first();
  await supInput.waitFor({ state: 'visible', timeout: 15000 });
  await supInput.click();

  // Tunggu modal Browse Supplier selesai load via AJAX (table tbody tr muncul)
  await createPage
    .waitForSelector('.modal.in table tbody tr, .modal.show table tbody tr, .modal.in input[type="text"], .modal.show input[type="text"]', {
      timeout: 10000
    })
    .catch(() => {});
  await createPage.waitForTimeout(900);

  // Gunakan HANYA nama supplier resmi dari DB_AJB_DASHBOARD (fallback JSON hanya jika DB kosong)
  const targetSupplierName = String(group.supplierName || group.vendorNameJson || '').trim();

  // Cari input filter KOLOM SUPPLIER NAME secara tepat (bukan Supplier Code!)
  const searchInputInfo = await createPage.evaluate(() => {
    const modals = Array.from(document.querySelectorAll('.modal.in, .modal.show, [role="dialog"]')).filter(
      (m) => m.offsetParent !== null
    );
    const root = modals[modals.length - 1] || document;
    const allInputs = Array.from(root.querySelectorAll('input[type="text"], input[type="search"], input:not([type])')).filter(
      (i) => i.offsetParent !== null && !i.disabled && !i.readOnly
    );

    // 1. Cari input berdasarkan atribut name/id/placeholder yang mengandung "name" / "supplier"
    let chosen = allInputs.find((i) => {
      const meta = `${i.name || ''} ${i.id || ''} ${i.placeholder || ''}`.toLowerCase();
      return (meta.includes('name') || meta.includes('nama')) && !meta.includes('code') && !meta.includes('kode');
    });

    // 2. Jika belum ketemu, cari berdasarkan posisi kolom header "Supplier Name" / "Name" di tr.filters
    if (!chosen) {
      const ths = Array.from(root.querySelectorAll('table thead tr:first-child th'));
      const filterTds = Array.from(root.querySelectorAll('table thead tr.filters td'));
      const nameColIdx = ths.findIndex((th) => {
        const t = String(th.textContent || '').trim().toUpperCase();
        return t.includes('NAME') || t.includes('NAMA') || t === 'SUPPLIER';
      });
      if (nameColIdx >= 0 && filterTds[nameColIdx]) {
        const colInp = filterTds[nameColIdx].querySelector('input');
        if (colInp && colInp.offsetParent !== null) chosen = colInp;
      }
    }

    // 3. Fallback: jika ada >1 input filter (biasanya col 0=Code, col 1=Name), ambil index 1, else index 0
    if (!chosen && allInputs.length > 0) {
      chosen = allInputs.length >= 2 ? allInputs[1] : allInputs[0];
    }

    if (chosen) {
      chosen.setAttribute('data-pp-sup-search', '1');
    }
    return {
      found: Boolean(chosen),
      chosenMeta: chosen ? `${chosen.id || ''} | ${chosen.name || ''}` : '',
      totalInputs: allInputs.length
    };
  });

  if (searchInputInfo.found) {
    const searchLoc = createPage.locator('input[data-pp-sup-search="1"]').first();
    await searchLoc.click().catch(() => {});
    await searchLoc.fill('');
    await searchLoc.fill(targetSupplierName);
    await searchLoc.press('Enter').catch(() => {});
    await createPage.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
    await createPage.waitForTimeout(1200);
  }

  // Pilih baris supplier yang cocok di dalam modal
  const pickResult = await createPage.evaluate((targetSup) => {
    const up = String(targetSup || '').trim().toUpperCase();
    const normUp = up.replace(/\s+/g, ' ');
    const modals = Array.from(document.querySelectorAll('.modal.in, .modal.show, [role="dialog"]')).filter(
      (m) => m.offsetParent !== null
    );
    const root = modals[modals.length - 1] || document;
    const rows = Array.from(root.querySelectorAll('table tbody tr')).filter(
      (tr) => tr.offsetParent !== null
    );

    const sampleRows = rows.slice(0, 3).map((tr) => String(tr.textContent || '').replace(/\s+/g, ' ').trim());
    let bestRow = null;

    // Prioritas 1: cell exact match
    for (const tr of rows) {
      const cells = Array.from(tr.querySelectorAll('td')).map((td) =>
        String(td.textContent || '').replace(/\s+/g, ' ').trim().toUpperCase()
      );
      if (cells.some((c) => c === normUp)) {
        bestRow = tr;
        break;
      }
    }
    // Prioritas 2: row text contains exact targetSup
    if (!bestRow) {
      for (const tr of rows) {
        const txt = String(tr.textContent || '').replace(/\s+/g, ' ').trim().toUpperCase();
        if (txt && txt.includes(normUp)) {
          bestRow = tr;
          break;
        }
      }
    }
    // Prioritas 3: jika hasil filter hanya 1 baris valid (bukan "No results found")
    if (!bestRow && rows.length === 1) {
      const onlyTxt = String(rows[0].textContent || '').toUpperCase();
      if (!onlyTxt.includes('NO RESULT') && !onlyTxt.includes('TIDAK ADA')) {
        bestRow = rows[0];
      }
    }

    if (!bestRow) {
      return { picked: false, rowCount: rows.length, sampleRows };
    }

    const actionEl =
      bestRow.querySelector('a.btn, button.btn, a[title*="Select" i], a[title*="Choose" i], a, button, input[type="radio"], input[type="checkbox"]');
    if (actionEl) {
      actionEl.click();
    } else {
      bestRow.click();
    }
    return { picked: true, rowCount: rows.length, sampleRows };
  }, targetSupplierName);

  if (!pickResult.picked) {
    throw new Error(
      `Supplier DB "${targetSupplierName}" tidak ditemukan di modal Select Supplier ESB (input=${searchInputInfo.chosenMeta || 'none'}, rows=${pickResult.rowCount}, sample=${pickResult.sampleRows.join(' || ') || '-'}).`
    );
  }
  await createPage.waitForTimeout(1200);

  // 3. Buka modal Browse Purchase Invoice (klik input Reference Number) lalu centang checkbox sesuai PI dari DB_AJB_DASHBOARD
  const refInputOpened = await createPage.evaluate(() => {
    const candidates = [
      '#refNumHead',
      '#referenceNumHead',
      '#purchaseInvoiceNumHead',
      '#selectedRefNumsHead',
      'input[name*="refNum" i]',
      'input[name*="reference" i]',
      'input[placeholder*="Ref" i]',
      'input[placeholder*="Invoice" i]',
      'a[href*="/purchase-invoice/browse"]',
      'button[data-url*="/purchase-invoice/browse"]'
    ];
    for (const sel of candidates) {
      const el = document.querySelector(sel);
      if (el && el.offsetParent !== null) {
        el.click();
        return { clicked: true, sel };
      }
    }
    // Fallback: cari label "Reference Number" / "Ref" lalu klik input readonly/browse di dekatnya
    const labels = Array.from(document.querySelectorAll('label'));
    for (const lbl of labels) {
      const t = String(lbl.textContent || '').trim().toUpperCase();
      if (t.includes('REF') || t.includes('INVOICE')) {
        const groupEl = lbl.closest('.form-group') || lbl.parentElement;
        const inp = groupEl && groupEl.querySelector('input[type="text"], a.open-modal-btn, button');
        if (inp && inp.offsetParent !== null) {
          inp.click();
          return { clicked: true, sel: `label:${t}` };
        }
      }
    }
    return { clicked: false, sel: '' };
  });

  if (!refInputOpened.clicked) {
    throw new Error('Input Reference Number untuk membuka Browse Purchase Invoice tidak ditemukan di form Create PP.');
  }

  // Tunggu modal #browse-purchase-invoice (#browse-purchase-invoice-gv) selesai load via AJAX
  await createPage.waitForSelector('#browse-purchase-invoice-gv', { timeout: 12000 });
  await createPage.waitForTimeout(800);

  // Scan & centang checkbox .ModalDialogCheckbox[data-transnum="<PI_NUMBER>"] yang sinkron dengan DB_AJB_DASHBOARD
  const checkVisiblePis = async (piList) => {
    return createPage.evaluate((wantedList) => {
      const checkedNow = [];
      const wantedUpper = new Set(wantedList.map((p) => String(p || '').trim().toUpperCase()));
      const boxes = Array.from(
        document.querySelectorAll('#browse-purchase-invoice-gv input.ModalDialogCheckbox[data-transnum]')
      );
      for (const chk of boxes) {
        const tn = String(chk.getAttribute('data-transnum') || '').trim().toUpperCase();
        if (wantedUpper.has(tn)) {
          if (!chk.checked) {
            chk.click();
          }
          if (!checkedNow.includes(tn)) checkedNow.push(tn);
        }
      }
      return checkedNow;
    }, piList);
  };

  const matchedPiSet = new Set(await checkVisiblePis(group.readyPiNumbers));

  // Jika ada PI yang belum terlihat di halaman 1 (misal kena pagination), filter 1 per 1 lewat TrPurchaseInvoiceHead[purchaseInvoiceNum]
  const missingPis = group.readyPiNumbers.filter((pi) => !matchedPiSet.has(String(pi || '').trim().toUpperCase()));
  if (missingPis.length > 0) {
    for (const pi of missingPis) {
      const piFilter = createPage
        .locator('#browse-purchase-invoice-gv input[name="TrPurchaseInvoiceHead[purchaseInvoiceNum]"]')
        .first();
      if ((await piFilter.count()) === 0) break;
      await piFilter.fill('');
      await piFilter.fill(pi);
      await piFilter.press('Enter').catch(() => {});
      await createPage.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
      await createPage.waitForTimeout(1000);
      const foundOnFilter = await checkVisiblePis([pi]);
      foundOnFilter.forEach((x) => matchedPiSet.add(x));
    }
  }

  const matchedPiInEsb = Array.from(matchedPiSet);
  if (matchedPiInEsb.length === 0) {
    throw new Error(
      `Reference PI (${group.readyPiNumbers.join(', ')}) tidak ditemukan di modal Purchase Invoice List ESB.`
    );
  }

  // Klik tombol Select (.ModalDialogMultiSelectButton) agar PI yang dicentang masuk ke form Purchase Payment
  const selectPiBtn = createPage
    .locator('#browse-purchase-invoice .ModalDialogMultiSelectButton, button.ModalDialogMultiSelectButton[data-grid-id="#browse-purchase-invoice-gv"]')
    .first();
  await selectPiBtn.waitFor({ state: 'visible', timeout: 8000 });
  await selectPiBtn.click();
  await createPage.waitForTimeout(1200);

  // 4. Pilih Bank Account di section "Purchase Payment Account" (dynamic Select2 ID, TANPA hardcode -nc-!)
  // JANGAN menyentuh input Bank Fee Amount!
  const coaSearchCode = String(group.bankAccount || '').split('-')[0].trim() || group.bankAccount;

  // Langkah 4A: Cek apakah <select> COA sudah punya daftar <option> statis -> langsung set via jQuery Select2
  const directSelectRes = await createPage.evaluate(
    ({ fullTarget, coaCode }) => {
      const norm = (s) => String(s || '').toUpperCase().replace(/\s+/g, '');
      const codeNorm = norm(coaCode);
      const fullNorm = norm(fullTarget);

      // Cari <select> COA di dalam panel Purchase Payment Account (atau seluruh form)
      const headings = Array.from(document.querySelectorAll('.panel-heading'));
      const accHeading = headings.find((h) =>
        String(h.textContent || '').toUpperCase().includes('PURCHASE PAYMENT ACCOUNT')
      );
      const root = (accHeading && accHeading.closest('.panel')) || document;
      const selects = Array.from(
        root.querySelectorAll('select[name*="coaNo" i], select[id*="coaNo" i], select')
      );

      for (const sel of selects) {
        const opts = Array.from(sel.options || []);
        const match =
          opts.find((o) => o.value && norm(o.textContent).includes(fullNorm)) ||
          opts.find((o) => o.value && norm(o.textContent).includes(codeNorm));
        if (match) {
          sel.value = match.value;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          if (window.jQuery) {
            try {
              window.jQuery(sel).val(match.value).trigger('change');
            } catch (_) {}
          }
          const rendered =
            root.querySelector('.select2-selection__rendered[id*="coaNo" i]') ||
            root.querySelector('.select2-selection__rendered');
          return {
            selected: true,
            method: 'direct_select',
            value: match.value,
            text: String(match.textContent || '').trim(),
            rendered: rendered ? String(rendered.textContent || '').trim() : ''
          };
        }
      }
      return { selected: false, selectCount: selects.length };
    },
    { fullTarget: group.bankAccount, coaCode: coaSearchCode }
  );

  if (!directSelectRes.selected) {
    // Langkah 4B: Fallback AJAX Select2 — klik container dinamis (tanpa hardcode -nc-), ketik kode COA, tunggu hasil, klik/Enter
    const bankSelContainer = createPage
      .locator(
        'span.select2-selection[aria-labelledby*="coaNo" i], .select2-selection__rendered[id*="coaNo" i]'
      )
      .first();

    if ((await bankSelContainer.count()) === 0) {
      throw new Error('Dropdown Select2 Bank Account (coaNo) tidak ditemukan di halaman Create PP.');
    }

    await bankSelContainer.scrollIntoViewIfNeeded().catch(() => {});
    await bankSelContainer.click();
    await createPage.waitForTimeout(500);

    const s2Search = createPage.locator('.select2-container--open input.select2-search__field').first();
    if ((await s2Search.count()) > 0 && (await s2Search.isVisible().catch(() => false))) {
      await s2Search.fill('');
      await s2Search.type(coaSearchCode, { delay: 30 });
      await createPage.waitForTimeout(900);
      await s2Search.press('Enter').catch(() => {});
      await createPage.waitForTimeout(500);
    }

    const renderedNow = await createPage.evaluate((coaCode) => {
      const norm = (s) => String(s || '').toUpperCase().replace(/\s+/g, '');
      const codeNorm = norm(coaCode);
      const openOpts = Array.from(document.querySelectorAll('.select2-container--open .select2-results__option'));
      if (openOpts.length > 0) {
        const match =
          openOpts.find((o) => norm(o.textContent).includes(codeNorm)) ||
          openOpts.find(
            (o) =>
              !o.classList.contains('select2-results__option--disabled') &&
              !String(o.textContent || '').toLowerCase().includes('select') &&
              !String(o.textContent || '').toLowerCase().includes('searching')
          );
        if (match) {
          match.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
          match.click();
        }
      }
      const rendered =
        document.querySelector('.select2-selection__rendered[id*="coaNo" i]') ||
        document.querySelector('span[aria-labelledby*="coaNo" i] .select2-selection__rendered');
      return rendered ? String(rendered.textContent || '').trim() : '';
    }, coaSearchCode);

    if (!renderedNow || renderedNow.toLowerCase().includes('select account')) {
      throw new Error(
        `Bank Account COA "${coaSearchCode}" gagal terpilih di Select2 Purchase Payment Account (terbaca: "${renderedNow || '-'}").`
      );
    }
  }
  await createPage.waitForTimeout(500);

  // 5. Isi Additional Information (#additionalInfo)
  const addInfoLoc = createPage.locator('#additionalInfo').first();
  if ((await addInfoLoc.count()) > 0) {
    await addInfoLoc.scrollIntoViewIfNeeded().catch(() => {});
    await addInfoLoc.fill(group.additionalInfo);
    await createPage.evaluate((val) => {
      const el = document.querySelector('#additionalInfo');
      if (el) {
        el.value = val;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }, group.additionalInfo);
  }

  // 6. Baca ulang Subtotal / Grand Total dari form ESB untuk analisa kecocokan
  const esbSubtotal = await createPage.evaluate(() => {
    const candidates = Array.from(
      document.querySelectorAll(
        'input[name*="grandTotal"], input[name*="totalPayment"], input[name*="paymentAmount"], #grandTotal, .grand-total, .total-payment'
      )
    );
    for (const el of candidates) {
      const raw = el.value !== undefined ? el.value : el.textContent;
      const cleaned = String(raw || '').replace(/Rp\.?/gi, '').replace(/[^0-9.,-]/g, '').trim();
      if (cleaned && cleaned !== '0') return cleaned;
    }
    return '';
  });
  const esbSubtotalNum = esbSubtotal ? parseAmountNum(esbSubtotal) : group.dbPiSubtotal;
  const subtotalMatch = Math.abs(esbSubtotalNum - group.excelSubtotal) <= 1;

  if (abortOnSubtotalMismatch && !subtotalMatch) {
    return {
      status: 'SUBTOTAL_MISMATCH',
      matchedPiInEsb,
      esbSubtotal: esbSubtotalNum,
      subtotalMatch: false,
      message: `Subtotal beda! Excel=Rp ${group.excelSubtotal.toLocaleString('id-ID')} vs ESB=Rp ${esbSubtotalNum.toLocaleString('id-ID')} — Save dibatalkan demi keamanan.`
    };
  }

  if (stopBeforeSave) {
    return {
      status: 'FILLED_REVIEW',
      matchedPiInEsb,
      esbSubtotal: esbSubtotalNum,
      subtotalMatch,
      keepTabOpen: true,
      message: `Form terisi lengkap (${matchedPiInEsb.length} PI, ${group.bankAccount}). Tab dibiarkan terbuka untuk review & klik Save manual.`
    };
  }

  // 7. Klik Save (#btnSave) + handle konfirmasi Bootbox / KrajeeDialog + verifikasi benar-benar tersimpan
  const saveBtn = createPage.locator('button#btnSave[type="submit"], #btnSave').first();
  await saveBtn.waitFor({ state: 'visible', timeout: 10000 });
  await saveBtn.scrollIntoViewIfNeeded().catch(() => {});
  await createPage.waitForTimeout(300);

  const navPromise = createPage
    .waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 20000 })
    .then(() => 'navigated')
    .catch(() => 'timeout');

  await saveBtn.click();

  const confirmBtn = createPage
    .locator('button[data-bb-handler="confirm"], .bootstrap-dialog.in .bootstrap-dialog-footer-buttons button.btn-warning, .bootstrap-dialog.in .bootstrap-dialog-footer-buttons button.btn-primary')
    .first();
  const confirmWait = confirmBtn
    .waitFor({ state: 'visible', timeout: 4500 })
    .then(() => 'confirm_modal')
    .catch(() => 'no_modal');

  const raceRes = await Promise.race([navPromise, confirmWait]);
  if (raceRes === 'confirm_modal') {
    await Promise.all([
      createPage.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 20000 }).catch(() => {}),
      confirmBtn.click()
    ]);
  } else if (raceRes !== 'navigated') {
    await navPromise;
  }
  await createPage.waitForTimeout(900);

  const finalUrl = String(createPage.url() || '');
  const stillOnCreate = finalUrl.toLowerCase().includes('/purchase-payment/create');
  if (stillOnCreate) {
    const formErrors = await createPage.evaluate(() => {
      const selectors = [
        '.has-error .help-block',
        '.alert-danger',
        '.alert-warning',
        '.error-summary li',
        '.bootbox-body',
        '.bootstrap-dialog-message',
        '.swal2-html-container',
        '.sweet-alert p',
        '.toast-message',
        '.noty_body'
      ];
      const errs = Array.from(document.querySelectorAll(selectors.join(', ')))
        .filter((el) => el.offsetParent !== null)
        .map((el) => String(el.textContent || '').replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      return Array.from(new Set(errs)).slice(0, 4);
    });
    return {
      status: 'ERROR',
      matchedPiInEsb,
      esbSubtotal: esbSubtotalNum,
      subtotalMatch,
      keepTabOpen: true,
      message: `Klik #btnSave masih di halaman create${formErrors.length > 0 ? ': ' + formErrors.join(' | ') : ' (tab dibiarkan terbuka agar terlihat validasi ESB-nya).'}`
    };
  }

  return {
    status: 'SAVED',
    matchedPiInEsb,
    esbSubtotal: esbSubtotalNum,
    subtotalMatch,
    message: `Berhasil disimpan (${matchedPiInEsb.length} PI, ${group.bankAccount}, Subtotal ${subtotalMatch ? 'COCOK' : 'BEDA'}).`
  };
}

/**
 * Menjalankan batch / per-supplier Purchase Payment Injector dengan Write-Ahead Audit Log & anti rate-limit.
 */
async function runPurchasePaymentInjector(
  page,
  {
    supplierGroups,
    paymentDateYmd,
    bankAccount,
    additionalInfo,
    dryRun = true,
    stopBeforeSave = false,
    abortOnSubtotalMismatch = true,
    sourceFileName = 'pp-upload.json',
    profile = 'central',
    shouldStop,
    onProgress
  }
) {
  if (!supplierGroups || supplierGroups.length === 0) {
    throw new Error('Tidak ada supplier yang dipilih untuk diproses.');
  }
  if (!paymentDateYmd) {
    throw new Error('Tanggal Payment wajib dipilih terlebih dahulu.');
  }

  const ppUrl = getPurchasePaymentUrl(profile);
  if (!dryRun) {
    onProgress?.({
      stage: 'checking',
      percent: 4,
      message: 'Memeriksa sesi login & halaman Purchase Payment ESB...'
    });
    let session = await evaluateSessionState(page);
    if (!session.isEsbDomain || !session.loggedIn) {
      throw new Error(session.reason || 'Wajib login ESB di Chrome CDP terlebih dahulu.');
    }
    if (!session.onPpPage) {
      await page.goto(ppUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.waitForTimeout(1000);
      session = await evaluateSessionState(page);
    }
    if (!session.ppSessionReady) {
      throw new Error(session.ppReason || 'Halaman /purchase-payment belum siap.');
    }
  }

  const runId = generatePpRunId();
  const startedAt = new Date().toISOString();
  const runData = {
    runId,
    profile,
    startedAt,
    finishedAt: null,
    dryRun: Boolean(dryRun),
    stopBeforeSave: Boolean(stopBeforeSave),
    stoppedByUser: false,
    sourceFileName,
    paymentDateYmd,
    bankAccount: bankAccount || '',
    additionalInfo: additionalInfo || '',
    summary: {
      totalSuppliers: supplierGroups.length,
      processedSuppliers: 0,
      savedSuppliers: 0,
      skippedSuppliers: 0,
      failedSuppliers: 0
    },
    suppliers: []
  };

  savePpRunArtifacts(runData);
  const context = page ? page.context() : null;

  for (let idx = 0; idx < supplierGroups.length; idx++) {
    if (shouldStop?.()) {
      runData.stoppedByUser = true;
      break;
    }

    const grp = supplierGroups[idx];
    const pct = Math.min(95, 10 + Math.round(((idx + 1) / supplierGroups.length) * 84));
    onProgress?.({
      stage: dryRun ? 'simulating' : 'injecting',
      percent: pct,
      totalSuppliers: supplierGroups.length,
      processedSuppliers: idx,
      currentSupplierName: grp.supplierName,
      message: `[${idx + 1}/${supplierGroups.length}] Memproses supplier "${grp.supplierName}" (${grp.readyPiNumbers.length} PI)...`
    });

    const audit = {
      supplierKey: grp.supplierKey,
      supplierName: grp.supplierName,
      vendorNameJson: grp.vendorNameJson,
      status: 'PENDING',
      grCount: grp.totalGrCount,
      piNumbers: grp.readyPiNumbers,
      excelSubtotal: grp.excelSubtotal,
      dbPiSubtotal: grp.dbPiSubtotal,
      esbSubtotal: null,
      subtotalMatch: grp.subtotalMatch,
      bankAccount: grp.bankAccount,
      additionalInfo: grp.additionalInfo,
      items: grp.items,
      message: ''
    };
    runData.suppliers.push(audit);

    let createPage = null;
    let keepTabOpen = false;
    try {
      if (!grp.readyPiNumbers || grp.readyPiNumbers.length === 0) {
        audit.status = 'SKIPPED';
        audit.message = `Dilewati: belum ada GR yang berstatus PI (siap bayar). NotInDB=${grp.notInDbCount}, BelumPI=${grp.noPiCount}, SudahPP=${grp.alreadyPpCount}.`;
        runData.summary.skippedSuppliers += 1;
        continue;
      }

      // Write-ahead log sebelum menyentuh ESB
      savePpRunArtifacts(runData);

      if (dryRun) {
        audit.esbSubtotal = grp.dbPiSubtotal;
        if (abortOnSubtotalMismatch && !grp.subtotalMatch) {
          audit.status = 'SUBTOTAL_MISMATCH';
          audit.message = `[DRY RUN] Subtotal beda: Excel=Rp ${grp.excelSubtotal.toLocaleString('id-ID')} vs DB PI=Rp ${grp.dbPiSubtotal.toLocaleString('id-ID')} (Selisih Rp ${grp.subtotalDiff.toLocaleString('id-ID')}).`;
          runData.summary.failedSuppliers += 1;
        } else {
          audit.status = 'DRY_RUN_OK';
          audit.message = `[DRY RUN] Siap inject ${grp.readyPiNumbers.length} PI (${grp.readyPiNumbers.join(', ')}) | Bank: ${grp.bankAccount} | Subtotal COCOK (Rp ${grp.excelSubtotal.toLocaleString('id-ID')}).`;
          runData.summary.savedSuppliers += 1;
        }
        continue;
      }

      // Buka halaman /purchase-payment/create di tab baru agar index tidak ter-reset
      const createUrl = new URL('/purchase-payment/create', 'https://erp.esb.co.id').toString();
      createPage = await context.newPage();
      await createPage.goto(createUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await createPage.waitForSelector('#supplierNameHead', { timeout: 20000 });
      await createPage.waitForTimeout(500);

      const res = await fillCreatePurchasePaymentForm(createPage, {
        group: grp,
        paymentDateYmd,
        abortOnSubtotalMismatch,
        stopBeforeSave
      });

      audit.status = res.status;
      audit.esbSubtotal = res.esbSubtotal;
      audit.subtotalMatch = res.subtotalMatch;
      audit.message = res.message;
      keepTabOpen = Boolean(res.keepTabOpen);

      if (res.status === 'SAVED' || res.status === 'FILLED_REVIEW') {
        runData.summary.savedSuppliers += 1;
      } else {
        runData.summary.failedSuppliers += 1;
      }
    } catch (err) {
      audit.status = 'ERROR';
      audit.message = err.message || String(err);
      runData.summary.failedSuppliers += 1;
    } finally {
      if (createPage && !keepTabOpen) {
        await createPage.close().catch(() => {});
      }
      runData.summary.processedSuppliers += 1;
      savePpRunArtifacts(runData);
      onProgress?.({
        processedSuppliers: runData.summary.processedSuppliers,
        lastSupplierResult: {
          supplierKey: grp.supplierKey,
          supplierName: grp.supplierName,
          status: audit.status,
          message: audit.message,
          esbSubtotal: audit.esbSubtotal,
          subtotalMatch: audit.subtotalMatch
        }
      });
    }

    // Jeda singkat anti rate-limit ESB
    if (!dryRun && idx < supplierGroups.length - 1 && !shouldStop?.()) {
      const doneCount = idx + 1;
      const isBatchBreak = doneCount % 8 === 0;
      const delayMs = isBatchBreak ? 4000 : 1500 + Math.floor(Math.random() * 700);
      if (isBatchBreak) {
        onProgress?.({
          stage: 'cooldown',
          message: `[${doneCount}/${supplierGroups.length}] Jeda singkat 4 dtk anti rate-limit ESB...`
        });
      }
      await page.waitForTimeout(delayMs).catch(() => {});
    }
  }

  runData.finishedAt = new Date().toISOString();
  const manifest = savePpRunArtifacts(runData);

  onProgress?.({
    stage: runData.stoppedByUser ? 'stopped' : 'done',
    percent: runData.stoppedByUser
      ? Math.round((runData.summary.processedSuppliers / Math.max(1, supplierGroups.length)) * 100)
      : 100,
    totalSuppliers: supplierGroups.length,
    processedSuppliers: runData.summary.processedSuppliers,
    currentSupplierName: '',
    message: runData.stoppedByUser
      ? `Dihentikan oleh user (${runData.summary.processedSuppliers}/${supplierGroups.length} supplier). Log tersimpan (${runId}).`
      : `${dryRun ? '[DRY RUN] ' : ''}Selesai! ${runData.summary.savedSuppliers}/${supplierGroups.length} supplier diproses. Log tersimpan (${runId}).`
  });

  return { runData, manifest };
}

module.exports = {
  PP_LOGS_DIR,
  resolveBankAccountRule,
  buildAdditionalInfo,
  parsePurchasePaymentUpload,
  matchAndGroupWithDb,
  runPurchasePaymentInjector,
  listSavedPpRuns
};
