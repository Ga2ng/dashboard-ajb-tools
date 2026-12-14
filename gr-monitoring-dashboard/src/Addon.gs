/**
 * Google Sheets Add-on: ESB Central Tools
 * Fitur 1: Download Sheet ke Excel (.xlsx) atau JSON (.json) — Single / Multiple Sheet
 * Fitur 2: Analisa Banding Sheet Excel Central vs CENTRAL_RAW_LAST_EXPORT -> Output Sheet Baru
 */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('ESB Central Tools')
    .addItem('1. Analisa Banding Excel Central vs Raw ESB', 'openAddonCompare')
    .addItem('2. Download Sheet ke Excel (.xlsx) / JSON', 'openAddonExport')
    .addToUi();
}

function openAddonCompare() {
  openAddonSidebar('compare');
}

function openAddonExport() {
  openAddonSidebar('export');
}

function openAddonSidebar(initialTab) {
  const template = createTemplateCompat('public/addon', 'addon');
  template.initialTab = initialTab === 'export' ? 'export' : 'compare';
  const html = template
    .evaluate()
    .setTitle('ESB Central Tools')
    .setWidth(400);
  SpreadsheetApp.getUi().showSidebar(html);
}

function addonGetSheetsList() {
  const ss = getTargetSpreadsheet();
  const activeName = ss.getActiveSheet() ? ss.getActiveSheet().getName() : '';
  const sheets = ss.getSheets().map(function (sh) {
    return {
      name: sh.getName(),
      rows: sh.getLastRow(),
      cols: sh.getLastColumn(),
      isActive: sh.getName() === activeName
    };
  });
  return JSON.parse(
    JSON.stringify({
      ok: true,
      spreadsheetName: ss.getName(),
      activeSheetName: activeName,
      sheets: sheets
    })
  );
}

/**
 * Mengambil isi 1 atau beberapa sheet sekaligus untuk didownload sebagai Excel (.xlsx) atau JSON (.json).
 */
function addonGetSheetsDataForExport(sheetNames) {
  if (!Array.isArray(sheetNames) || sheetNames.length === 0) {
    throw new Error('Pilih minimal 1 sheet untuk didownload.');
  }
  const ss = getTargetSpreadsheet();
  const result = [];

  for (let i = 0; i < sheetNames.length; i++) {
    const name = String(sheetNames[i] || '').trim();
    const sh = ss.getSheetByName(name);
    if (!sh) continue;
    const lastRow = sh.getLastRow();
    const lastCol = sh.getLastColumn();
    let values = [];
    if (lastRow > 0 && lastCol > 0) {
      const raw = sh.getRange(1, 1, lastRow, lastCol).getValues();
      values = raw.map(function (row) {
        return row.map(function (cell) {
          if (cell instanceof Date) {
            return Utilities.formatDate(cell, 'Asia/Jakarta', 'yyyy-MM-dd');
          }
          return cell === null || cell === undefined ? '' : cell;
        });
      });
    }
    result.push({
      name: name,
      rows: lastRow,
      cols: lastCol,
      data: values
    });
  }

  if (result.length === 0) {
    throw new Error('Sheet yang dipilih tidak ditemukan.');
  }

  return JSON.parse(
    JSON.stringify({
      ok: true,
      spreadsheetName: ss.getName(),
      exportedAt: nowWibString(),
      sheets: result
    })
  );
}

/**
 * Parser angka fleksibel untuk format Rupiah Indonesia (" Rp 1.353.000 ", "Rp 262.801")
 * maupun format ESB ("1,050,000.00", "222000").
 */
function addonParseMoney(val) {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;

  let s = String(val)
    .replace(/Rp\.?/gi, '')
    .replace(/\s+/g, '')
    .trim();
  if (!s || s === '-' || s.indexOf('#') === 0) return 0;

  // Format US/ESB: 1,050,000.00 atau 170,000.50
  if (/^-?[\d,]+\.\d{1,4}$/.test(s)) {
    const n = Number(s.replace(/,/g, ''));
    return Number.isFinite(n) ? n : 0;
  }
  // Format ID dengan desimal koma: 1.353.000,50
  if (/^-?[\d.]+,\d{1,4}$/.test(s)) {
    const n = Number(s.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(n) ? n : 0;
  }
  // Format ID ribuan titik tanpa desimal: 717.000 atau 1.353.000
  if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) {
    const n = Number(s.replace(/\./g, ''));
    return Number.isFinite(n) ? n : 0;
  }
  // Format ribuan koma tanpa desimal: 717,000
  if (/^-?\d{1,3}(,\d{3})+$/.test(s)) {
    const n = Number(s.replace(/,/g, ''));
    return Number.isFinite(n) ? n : 0;
  }

  const cleaned = Number(s.replace(/[^0-9.-]/g, ''));
  return Number.isFinite(cleaned) ? cleaned : 0;
}

function addonNormalizeGr(val) {
  return String(val || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

/**
 * Mendeteksi header blok pada sheet Excel import Central (mendukung blok Non-PPN maupun PPN dalam 1 sheet).
 */
function detectExcelHeaderBlock(rowDisplay) {
  const norm = rowDisplay.map(function (c) {
    return String(c || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');
  });

  const grIdx = norm.findIndex(function (h) {
    return (
      h.indexOf('no good receive') !== -1 ||
      h.indexOf('good receive') !== -1 ||
      h.indexOf('goods receipt number') !== -1 ||
      h === 'no gr' ||
      h === 'no. gr' ||
      h === 'gr number'
    );
  });
  if (grIdx === -1) return null;

  const findCol = function (patterns) {
    for (let p = 0; p < patterns.length; p++) {
      const idx = norm.findIndex(function (h) {
        return h.indexOf(patterns[p]) !== -1;
      });
      if (idx !== -1) return idx;
    }
    return -1;
  };

  const afterTaxIdx = findCol(['after tax', 'setelah pajak', 'grand total']);
  const beforeTaxIdx = findCol(['before tax', 'sebelum pajak', 'dpp']);
  const ppnIdx = findCol(['ppn', 'tax', 'pajak']);
  const nominalIdx = findCol(['nominal', 'amount', 'harga', 'total']);
  const discIdx = findCol(['disc', 'diskon']);
  const subTotalIdx = findCol(['sub total', 'subtotal']);
  const supplierIdx = findCol(['suplier', 'supplier', 'vendor']);
  const itemsIdx = findCol(['items', 'item', 'produk', 'product', 'deskripsi']);
  const outletIdx = findCol(['outlet', 'branch', 'cabang']);
  const qtyIdx = findCol(['qty', 'jumlah']);
  const dateIdx = findCol(['tanggal terima', 'tgl terima', 'tanggal', 'date']);
  const invIdx = findCol(['nomor invoice', 'no invoice', 'invoice']);
  const noIdx = norm.findIndex(function (h) {
    return h === 'no' || h === 'no.';
  });

  const isPpnBlock = afterTaxIdx !== -1 || ppnIdx !== -1;

  return {
    blockType: isPpnBlock ? 'PPN' : 'NON-PPN',
    noIdx: noIdx,
    dateIdx: dateIdx,
    grIdx: grIdx,
    invIdx: invIdx,
    itemsIdx: itemsIdx,
    outletIdx: outletIdx,
    qtyIdx: qtyIdx,
    nominalIdx: isPpnBlock && afterTaxIdx !== -1 ? afterTaxIdx : nominalIdx,
    beforeTaxIdx: beforeTaxIdx,
    ppnIdx: ppnIdx,
    discIdx: discIdx,
    subTotalIdx: subTotalIdx,
    supplierIdx: supplierIdx
  };
}

/**
 * Mem-parsing seluruh baris transaksi dari sheet Excel Central import (contoh: example_excel).
 */
function parseImportedCentralExcelSheet(sheet) {
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 2 || lastCol < 2) {
    throw new Error('Sheet Excel "' + sheet.getName() + '" kosong atau tidak memiliki data.');
  }

  const rawValues = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  const dispValues = sheet.getRange(1, 1, lastRow, lastCol).getDisplayValues();

  const records = [];
  let activeBlock = null;
  let blockCounter = 0;

  for (let r = 0; r < dispValues.length; r++) {
    const dispRow = dispValues[r];
    const rawRow = rawValues[r];

    const detected = detectExcelHeaderBlock(dispRow);
    if (detected) {
      blockCounter += 1;
      activeBlock = detected;
      activeBlock.blockLabel = 'Blok ' + blockCounter + ' (' + detected.blockType + ')';
      continue;
    }

    if (!activeBlock) continue;

    // Lewati baris kosong atau baris judul/footer (misal "CENTRAL CIAMSO INDONESIA", "TOTAL")
    const joined = dispRow
      .map(function (c) {
        return String(c || '').trim();
      })
      .join('');
    if (!joined) continue;

    const firstCellUpper = String(dispRow[0] || '').trim().toUpperCase();
    if (
      firstCellUpper.indexOf('CENTRAL CIAMSO') === 0 ||
      firstCellUpper === 'TOTAL' ||
      firstCellUpper === 'GRAND TOTAL' ||
      firstCellUpper.indexOf('PREPARE BY') !== -1
    ) {
      continue;
    }

    const grRaw = activeBlock.grIdx >= 0 ? dispRow[activeBlock.grIdx] : '';
    const grNorm = addonNormalizeGr(grRaw);
    const itemsVal = activeBlock.itemsIdx >= 0 ? String(dispRow[activeBlock.itemsIdx] || '').trim() : '';
    const supplierVal =
      activeBlock.supplierIdx >= 0 ? String(dispRow[activeBlock.supplierIdx] || '').trim() : '';

    const rawNomVal =
      activeBlock.nominalIdx >= 0
        ? rawRow[activeBlock.nominalIdx] !== '' && rawRow[activeBlock.nominalIdx] !== null
          ? rawRow[activeBlock.nominalIdx]
          : dispRow[activeBlock.nominalIdx]
        : 0;
    let nominalExcel = addonParseMoney(rawNomVal);

    const discVal =
      activeBlock.discIdx >= 0
        ? addonParseMoney(rawRow[activeBlock.discIdx] || dispRow[activeBlock.discIdx])
        : 0;
    if (activeBlock.blockType === 'NON-PPN' && discVal > 0) {
      nominalExcel = Math.max(0, nominalExcel - discVal);
    }

    const beforeTaxVal =
      activeBlock.beforeTaxIdx >= 0
        ? addonParseMoney(rawRow[activeBlock.beforeTaxIdx] || dispRow[activeBlock.beforeTaxIdx])
        : 0;

    // Pastikan ini benar-benar baris data (punya GR, atau punya Items + Nominal/Supplier)
    if (!grNorm && !(itemsVal && (nominalExcel > 0 || supplierVal))) {
      continue;
    }

    records.push({
      rowNum: r + 1,
      blockLabel: activeBlock.blockLabel,
      blockType: activeBlock.blockType,
      grNumber: grNorm,
      tanggalTerima: activeBlock.dateIdx >= 0 ? String(dispRow[activeBlock.dateIdx] || '').trim() : '',
      nomorInvoice: activeBlock.invIdx >= 0 ? String(dispRow[activeBlock.invIdx] || '').trim() : '',
      items: itemsVal,
      outlet: activeBlock.outletIdx >= 0 ? String(dispRow[activeBlock.outletIdx] || '').trim() : '',
      qty: activeBlock.qtyIdx >= 0 ? String(dispRow[activeBlock.qtyIdx] || '').trim() : '',
      nominalExcel: Math.round(nominalExcel * 100) / 100,
      nominalBeforeTax: Math.round(beforeTaxVal * 100) / 100,
      disc: Math.round(discVal * 100) / 100,
      supplierExcel: supplierVal
    });
  }

  if (blockCounter === 0) {
    throw new Error(
      'Header kolom "No Good Receive" tidak ditemukan di sheet "' +
        sheet.getName() +
        '". Pastikan memilih sheet Excel yang sesuai format example_excel.'
    );
  }

  return records;
}

/**
 * Mengagregasi sheet patokan ESB per Nomor GR.
 * Mendukung 2 format sekaligus:
 * 1. CENTRAL_PO_FLOW_DATA / PO_FLOW_DATA (PATOKAN UTAMA kumulatif — tidak pernah terhapus saat sync)
 * 2. CENTRAL_RAW_LAST_EXPORT / RAW_LAST_EXPORT (opsional jika dipilih manual)
 */
function parseRawLastExportByGr(rawSheet) {
  const lastRow = rawSheet.getLastRow();
  const lastCol = rawSheet.getLastColumn();
  if (lastRow < 2 || lastCol < 5) {
    throw new Error('Sheet patokan ESB "' + rawSheet.getName() + '" kosong.');
  }

  const rawValues = rawSheet.getRange(1, 1, lastRow, lastCol).getValues();
  const dispValues = rawSheet.getRange(1, 1, lastRow, lastCol).getDisplayValues();

  // Cek apakah format PO_FLOW_DATA (Header baris 1: PO_NUMBER ... GR_NUMBER ... GR_TOTAL)
  const firstNorm = dispValues[0].map(function (c) {
    return String(c || '').trim().toUpperCase();
  });
  const poFlowGrIdx = firstNorm.indexOf('GR_NUMBER');
  if (poFlowGrIdx !== -1 && firstNorm.indexOf('PO_NUMBER') !== -1) {
    const idxPo = firstNorm.indexOf('PO_NUMBER');
    const idxBranch = firstNorm.indexOf('BRANCH_NAME');
    const idxSupplier = firstNorm.indexOf('SUPPLIER_NAME');
    const idxPoTotal = firstNorm.indexOf('PO_TOTAL');
    const idxGrDate = firstNorm.indexOf('GR_DATE');
    const idxGrTotal = firstNorm.indexOf('GR_TOTAL');
    const idxPi = firstNorm.indexOf('PI_NUMBER');
    const idxPp = firstNorm.indexOf('PP_NUMBER');
    const idxRp = firstNorm.indexOf('RP_NUMBER');

    const byGr = {};
    for (let r = 1; r < dispValues.length; r++) {
      const dispRow = dispValues[r];
      const rawRow = rawValues[r];
      const grCell = String(dispRow[poFlowGrIdx] || '').trim();
      if (!grCell) continue;

      const grParts = grCell
        .split(/[,;]+/)
        .map(function (x) {
          return addonNormalizeGr(x);
        })
        .filter(Boolean);
      if (grParts.length === 0) continue;

      const grTot =
        idxGrTotal >= 0
          ? addonParseMoney(
              rawRow[idxGrTotal] !== '' && rawRow[idxGrTotal] !== null
                ? rawRow[idxGrTotal]
                : dispRow[idxGrTotal]
            )
          : 0;
      const poTot =
        idxPoTotal >= 0
          ? addonParseMoney(
              rawRow[idxPoTotal] !== '' && rawRow[idxPoTotal] !== null
                ? rawRow[idxPoTotal]
                : dispRow[idxPoTotal]
            )
          : 0;
      const effectiveTotal = grTot > 0 ? grTot : poTot;

      const poNum = idxPo >= 0 ? String(dispRow[idxPo] || '').trim() : '';
      const piNum = idxPi >= 0 ? String(dispRow[idxPi] || '').trim() : '';
      const ppNum = idxPp >= 0 ? String(dispRow[idxPp] || '').trim() : '';
      const rpNum = idxRp >= 0 ? String(dispRow[idxRp] || '').trim() : '';
      const supplier = idxSupplier >= 0 ? String(dispRow[idxSupplier] || '').trim() : '';
      const branch = idxBranch >= 0 ? String(dispRow[idxBranch] || '').trim() : '';
      const grDate =
        idxGrDate >= 0 ? formatDateYmd(rawRow[idxGrDate] || dispRow[idxGrDate]) : '';

      for (let g = 0; g < grParts.length; g++) {
        const grNum = grParts[g];
        if (!byGr[grNum]) {
          byGr[grNum] = {
            grNumber: grNum,
            grDate: grDate,
            supplier: supplier,
            branch: branch,
            grTotal: 0,
            products: [],
            poNumbers: {},
            piNumbers: {},
            ppNumbers: {},
            rpNumbers: {},
            lineCount: 0
          };
        }
        const entry = byGr[grNum];
        entry.grTotal = Math.round((entry.grTotal + effectiveTotal) * 100) / 100;
        entry.lineCount += 1;
        if (poNum) entry.poNumbers[poNum] = true;
        if (piNum) entry.piNumbers[piNum] = true;
        if (ppNum) entry.ppNumbers[ppNum] = true;
        if (rpNum) entry.rpNumbers[rpNum] = true;
      }
    }
    return byGr;
  }

  // Fallback format RAW_LAST_EXPORT (header biasanya di baris 5: Goods Receipt Number)
  let headerRowIdx = -1;
  let colMap = null;
  for (let r = 0; r < Math.min(15, dispValues.length); r++) {
    const norm = dispValues[r].map(function (c) {
      return String(c || '').trim().toLowerCase();
    });
    const grNumIdx = norm.indexOf('goods receipt number');
    if (grNumIdx !== -1) {
      headerRowIdx = r;
      colMap = {
        branchIdx: norm.indexOf('branch name'),
        supplierIdx: norm.indexOf('supplier name'),
        productIdx: norm.indexOf('product name'),
        poNumIdx: norm.indexOf('purchase number'),
        poTotalIdx: norm.indexOf('purchase total'),
        grNumIdx: grNumIdx,
        grDateIdx: norm.indexOf('goods receipt date'),
        grTotalIdx: norm.indexOf('goods receipt total'),
        piNumIdx: norm.indexOf('purchase invoice number'),
        piTotalIdx: norm.indexOf('purchase invoice total'),
        ppNumIdx: norm.indexOf('purchase payment number'),
        rpNumIdx: norm.indexOf('release payment number')
      };
      break;
    }
  }

  if (headerRowIdx === -1 || !colMap) {
    throw new Error(
      'Header "GR_NUMBER" / "Goods Receipt Number" tidak ditemukan pada sheet "' +
        rawSheet.getName() +
        '".'
    );
  }

  const byGr = {};
  for (let r = headerRowIdx + 1; r < dispValues.length; r++) {
    const dispRow = dispValues[r];
    const rawRow = rawValues[r];
    const grNum = addonNormalizeGr(dispRow[colMap.grNumIdx]);
    if (!grNum) continue;

    const grLineTotal =
      colMap.grTotalIdx >= 0
        ? addonParseMoney(
            rawRow[colMap.grTotalIdx] !== '' && rawRow[colMap.grTotalIdx] !== null
              ? rawRow[colMap.grTotalIdx]
              : dispRow[colMap.grTotalIdx]
          )
        : 0;

    if (!byGr[grNum]) {
      byGr[grNum] = {
        grNumber: grNum,
        grDate: colMap.grDateIdx >= 0 ? formatDateYmd(rawRow[colMap.grDateIdx] || dispRow[colMap.grDateIdx]) : '',
        supplier: colMap.supplierIdx >= 0 ? String(dispRow[colMap.supplierIdx] || '').trim() : '',
        branch: colMap.branchIdx >= 0 ? String(dispRow[colMap.branchIdx] || '').trim() : '',
        grTotal: 0,
        products: [],
        poNumbers: {},
        piNumbers: {},
        ppNumbers: {},
        rpNumbers: {},
        lineCount: 0
      };
    }

    const entry = byGr[grNum];
    entry.grTotal = Math.round((entry.grTotal + grLineTotal) * 100) / 100;
    entry.lineCount += 1;

    if (colMap.productIdx >= 0) {
      const prod = String(dispRow[colMap.productIdx] || '').trim();
      if (prod && entry.products.indexOf(prod) === -1) {
        entry.products.push(prod);
      }
    }
    if (colMap.poNumIdx >= 0 && dispRow[colMap.poNumIdx]) {
      entry.poNumbers[String(dispRow[colMap.poNumIdx]).trim()] = true;
    }
    if (colMap.piNumIdx >= 0 && dispRow[colMap.piNumIdx]) {
      entry.piNumbers[String(dispRow[colMap.piNumIdx]).trim()] = true;
    }
    if (colMap.ppNumIdx >= 0 && dispRow[colMap.ppNumIdx]) {
      entry.ppNumbers[String(dispRow[colMap.ppNumIdx]).trim()] = true;
    }
    if (colMap.rpNumIdx >= 0 && dispRow[colMap.rpNumIdx]) {
      entry.rpNumbers[String(dispRow[colMap.rpNumIdx]).trim()] = true;
    }
  }

  return byGr;
}

/**
 * Menjalankan analisa komparasi Excel Central vs CENTRAL_RAW_LAST_EXPORT dan menulis hasilnya ke sheet baru.
 */
function addonHasOngkirKeyword(text) {
  return /\b(ongkir|ongkos\s*kirim|biaya\s*kirim|delivery|ekspedisi|kurir|pengiriman)\b/i.test(
    String(text || '')
  );
}

function addonRunCentralComparison(params) {
  const p = params || {};
  const excelSheetName = String(p.excelSheetName || '').trim();
  const rawSheetName = String(p.rawSheetName || 'CENTRAL_PO_FLOW_DATA').trim();
  const toleranceRp = Math.max(0, Number(p.toleranceRp !== undefined ? p.toleranceRp : 10));
  const includeMissingFromExcel = p.includeMissingFromExcel !== false;

  if (!excelSheetName) {
    throw new Error('Pilih sheet Excel Central yang akan dibandingkan terlebih dahulu.');
  }
  if (excelSheetName === rawSheetName) {
    throw new Error('Sheet Excel dan Sheet Raw Export tidak boleh sama.');
  }

  const ss = getTargetSpreadsheet();
  const excelSheet = ss.getSheetByName(excelSheetName);
  const rawSheet = ss.getSheetByName(rawSheetName);

  if (!excelSheet) throw new Error('Sheet "' + excelSheetName + '" tidak ditemukan.');
  if (!rawSheet) throw new Error('Sheet "' + rawSheetName + '" tidak ditemukan.');

  const excelRows = parseImportedCentralExcelSheet(excelSheet);
  const rawByGr = parseRawLastExportByGr(rawSheet);

  // Hitung frekuensi No GR di Excel untuk mendeteksi duplikat input
  const excelGrCount = {};
  for (let i = 0; i < excelRows.length; i++) {
    const gr = excelRows[i].grNumber;
    if (gr) excelGrCount[gr] = (excelGrCount[gr] || 0) + 1;
  }

  const matchedRawGrs = {};
  const auditRows = [];
  const counts = {
    cocok: 0,
    hargaBeda: 0,
    adaOngkir: 0,
    sudahPi: 0,
    tidakAdaDiEsb: 0,
    tidakAdaDiExcel: 0,
    duplikatExcel: 0,
    grKosongExcel: 0
  };
  let totalNominalExcel = 0;
  let totalNominalRawMatched = 0;

  for (let i = 0; i < excelRows.length; i++) {
    const ex = excelRows[i];
    totalNominalExcel += ex.nominalExcel;

    const raw = ex.grNumber ? rawByGr[ex.grNumber] : null;
    const isDup = Boolean(ex.grNumber && excelGrCount[ex.grNumber] > 1);
    const hasOngkir = addonHasOngkirKeyword(ex.items + ' ' + ex.supplierExcel + ' ' + ex.nomorInvoice);
    const notes = [];
    let status = '';

    if (!ex.grNumber) {
      status = 'NO GR KOSONG DI EXCEL';
      counts.grKosongExcel += 1;
      notes.push('Kolom No Good Receive kosong pada baris Excel #' + ex.rowNum);
      if (hasOngkir) notes.push('TERDETEKSI KETERANGAN ONGKIR pada baris ini.');
    } else if (!raw) {
      status = 'GR TIDAK ADA DI ESB RAW';
      counts.tidakAdaDiEsb += 1;
      notes.push(
        'No GR "' +
          ex.grNumber +
          '" tidak ditemukan di ' +
          rawSheetName +
          ' (cek typo No GR atau beda periode export).'
      );
      if (hasOngkir) notes.push('TERDETEKSI KETERANGAN ONGKIR.');
      if (isDup) notes.push('PERINGATAN: No GR ini juga terinput ganda (' + excelGrCount[ex.grNumber] + 'x) di Excel!');
    } else {
      matchedRawGrs[ex.grNumber] = true;
      totalNominalRawMatched += raw.grTotal;
      const diff = Math.round((ex.nominalExcel - raw.grTotal) * 100) / 100;
      const absDiff = Math.abs(diff);
      const piList = Object.keys(raw.piNumbers);
      const ppList = Object.keys(raw.ppNumbers);
      const rpList = Object.keys(raw.rpNumbers);
      const alreadyPi = piList.length > 0;

      if (isDup) {
        status = 'GR DUPLIKAT DI EXCEL';
        counts.duplikatExcel += 1;
        notes.push('No GR diinput ' + excelGrCount[ex.grNumber] + 'x di Excel!');
      }

      if (alreadyPi) {
        counts.sudahPi += 1;
        if (!status) {
          status = 'SUDAH DI-PI (CEK DOBEL)';
        }
        let piMsg = 'PERINGATAN BEFORE-PI: No GR ini SUDAH DI-PI di ESB (' + piList.join(', ') + ')';
        if (ppList.length > 0) piMsg += ' | PP: ' + ppList.join(', ');
        if (rpList.length > 0) piMsg += ' | RP: ' + rpList.join(', ');
        notes.push(piMsg + '.');

        if (absDiff > toleranceRp) {
          const arahPi = diff > 0 ? 'Excel lebih BESAR' : 'Excel lebih KECIL';
          notes.push(
            (hasOngkir ? 'Ada ongkir & ' : '') +
              arahPi +
              ' Rp ' +
              Math.abs(diff).toLocaleString('id-ID') +
              ' dibanding ESB.'
          );
        } else {
          notes.push('Nominal cocok, namun dokumen sudah berstatus PI.');
        }
      } else if (absDiff <= toleranceRp) {
        if (!status) {
          status = 'COCOK (OK)';
          counts.cocok += 1;
        }
        notes.push('Nominal cocok dengan ESB & belum di-PI (siap proses PI).');
      } else if (hasOngkir) {
        if (!status) {
          status = 'HARGA BEDA (ONGKIR)';
          counts.adaOngkir += 1;
        }
        notes.push(
          'HARGA BEDA (ONGKIR): Selisih Rp ' +
            Math.abs(diff).toLocaleString('id-ID') +
            ' (tambahkan biaya ongkir saat PI agar total sama dengan Excel).'
        );
      } else {
        if (!status) {
          status = 'HARGA BEDA (SELISIH)';
          counts.hargaBeda += 1;
        }
        const arah = diff > 0 ? 'Excel lebih BESAR' : 'Excel lebih KECIL';
        notes.push(arah + ' Rp ' + Math.abs(diff).toLocaleString('id-ID') + ' dibanding ESB.');

        // Cek apakah nominal ESB ternyata cocok dengan Before Tax (kasus PPN belum masuk / dobel PPN)
        if (ex.nominalBeforeTax > 0 && Math.abs(ex.nominalBeforeTax - raw.grTotal) <= toleranceRp) {
          notes.push('INDIKASI PPN: Nilai ESB cocok dengan Amount Before Tax (belum termasuk PPN 11%).');
        }
      }
    }

    const diffVal = raw ? Math.round((ex.nominalExcel - raw.grTotal) * 100) / 100 : ex.nominalExcel;

    auditRows.push({
      status: status,
      isOngkirDiff: status === 'HARGA BEDA (ONGKIR)',
      isAlreadyPi: status === 'SUDAH DI-PI (CEK DOBEL)',
      sortWeight:
        status === 'GR TIDAK ADA DI ESB RAW'
          ? 1
          : status === 'SUDAH DI-PI (CEK DOBEL)'
          ? 2
          : status === 'HARGA BEDA (SELISIH)'
          ? 3
          : status === 'HARGA BEDA (ONGKIR)'
          ? 4
          : status === 'GR DUPLIKAT DI EXCEL' || status === 'NO GR KOSONG DI EXCEL'
          ? 5
          : status === 'GR ADA DI ESB, TIDAK ADA DI EXCEL'
          ? 6
          : 7,
      row: [
        status,
        ex.grNumber || '(KOSONG)',
        ex.rowNum,
        ex.blockLabel,
        ex.tanggalTerima,
        raw ? raw.grDate : '',
        ex.supplierExcel,
        raw ? raw.supplier : '',
        ex.items,
        raw ? raw.products.slice(0, 5).join(', ') + (raw.products.length > 5 ? ' (+' + (raw.products.length - 5) + ')' : '') : '',
        ex.nominalExcel,
        ex.nominalBeforeTax || '',
        raw ? raw.grTotal : 0,
        diffVal,
        raw ? Object.keys(raw.poNumbers).join(', ') : '',
        raw ? Object.keys(raw.piNumbers).join(', ') : '',
        notes.join(' | ')
      ]
    });
  }

  // Cek GR yang ada di CENTRAL_RAW_LAST_EXPORT tetapi TIDAK ADA di Excel import
  let totalNominalMissingExcel = 0;
  if (includeMissingFromExcel) {
    const rawGrKeys = Object.keys(rawByGr).sort();
    for (let i = 0; i < rawGrKeys.length; i++) {
      const gr = rawGrKeys[i];
      if (matchedRawGrs[gr]) continue;
      const raw = rawByGr[gr];
      counts.tidakAdaDiExcel += 1;
      totalNominalMissingExcel += raw.grTotal;

      auditRows.push({
        status: 'GR ADA DI ESB, TIDAK ADA DI EXCEL',
        sortWeight: 4,
        row: [
          'GR ADA DI ESB, TIDAK ADA DI EXCEL',
          raw.grNumber,
          '-',
          '-',
          '',
          raw.grDate,
          '',
          raw.supplier,
          '',
          raw.products.slice(0, 5).join(', ') + (raw.products.length > 5 ? ' (+' + (raw.products.length - 5) + ')' : ''),
          0,
          '',
          raw.grTotal,
          Math.round(-raw.grTotal * 100) / 100,
          Object.keys(raw.poNumbers).join(', '),
          Object.keys(raw.piNumbers).join(', '),
          'Tercatat di ' + rawSheetName + ' (' + raw.lineCount + ' item), belum ada di sheet ' + excelSheetName
        ]
      });
    }
  }

  // Urutkan: Yang salah / selisih paling atas, COCOK (OK) paling bawah agar cepat diaudit!
  auditRows.sort(function (a, b) {
    return a.sortWeight - b.sortWeight || String(a.row[1]).localeCompare(String(b.row[1]));
  });

  // Buat nama sheet baru yang unik
  const stamp = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'ddMM_HHmm');
  const cleanSrc = excelSheetName.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 18);
  let targetName = String(p.outputSheetName || '').trim() || 'BANDING_' + cleanSrc + '_' + stamp;
  if (ss.getSheetByName(targetName)) {
    targetName = targetName.slice(0, 26) + '_' + String(Date.now()).slice(-3);
  }

  const outSheet = ss.insertSheet(targetName);
  const totalRawGrUnique = Object.keys(rawByGr).length;
  const totalSelisihNominal = Math.round((totalNominalExcel - totalNominalRawMatched) * 100) / 100;

  const summaryBlock = [
    ['HASIL ANALISA BANDING EXCEL CENTRAL VS RAW ESB', '', '', ''],
    ['Sheet Excel Import', excelSheetName, 'Waktu Analisa (WIB)', nowWibString()],
    ['Sheet Pembanding (Raw ESB)', rawSheetName, 'Toleransi Pembulatan', 'Rp ' + toleranceRp],
    ['Total Baris Excel Dianalisa', excelRows.length, 'Total GR Unik di Raw ESB', totalRawGrUnique],
    ['COCOK (OK — BELUM PI)', counts.cocok, 'HARGA BEDA (SELISIH)', counts.hargaBeda],
    ['SUDAH DI-PI (CEK DOBEL)', counts.sudahPi, 'GR TIDAK ADA DI ESB', counts.tidakAdaDiEsb],
    ['HARGA BEDA (ONGKIR)', counts.adaOngkir, 'GR DUPLIKAT / KOSONG / BELUM DI EXCEL', counts.duplikatExcel + counts.grKosongExcel + counts.tidakAdaDiExcel],
    ['Total Nominal Excel (Rp)', Math.round(totalNominalExcel), 'Total Nominal Raw (GR Cocok/Match)', Math.round(totalNominalRawMatched)],
    ['Selisih Nominal (Excel - Raw Match)', Math.round(totalSelisihNominal), 'Nominal GR ESB Belum Masuk Excel', Math.round(totalNominalMissingExcel)]
  ];

  outSheet.getRange(1, 1, summaryBlock.length, 4).setValues(summaryBlock);
  outSheet.getRange('A1:D1').setFontWeight('bold').setBackground('#0f766e').setFontColor('#ffffff');
  outSheet.getRange('A2:A9').setFontWeight('bold').setBackground('#f8fafc');
  outSheet.getRange('C2:C9').setFontWeight('bold').setBackground('#f8fafc');
  outSheet.getRange('B8:B9').setNumberFormat('#,##0');
  outSheet.getRange('D8:D9').setNumberFormat('#,##0');

  const tableHeaderRow = 11;
  const tableHeaders = [
    'STATUS_AUDIT',
    'NO_GR',
    'BARIS_EXCEL',
    'BLOK_EXCEL',
    'TGL_TERIMA_EXCEL',
    'TGL_GR_ESB',
    'SUPPLIER_EXCEL',
    'SUPPLIER_ESB',
    'ITEMS_EXCEL',
    'PRODUK_ESB',
    'NOMINAL_EXCEL',
    'BEFORE_TAX_EXCEL',
    'NOMINAL_ESB_RAW',
    'SELISIH_RP',
    'NO_PO_ESB',
    'NO_PI_ESB',
    'CATATAN_ANALISA'
  ];

  outSheet.getRange(tableHeaderRow, 1, 1, tableHeaders.length).setValues([tableHeaders]);
  outSheet
    .getRange(tableHeaderRow, 1, 1, tableHeaders.length)
    .setFontWeight('bold')
    .setBackground('#0f172a')
    .setFontColor('#ffffff');

  if (auditRows.length > 0) {
    const bodyValues = auditRows.map(function (a) {
      return a.row;
    });
    const startDataRow = tableHeaderRow + 1;
    outSheet
      .getRange(startDataRow, 1, bodyValues.length, tableHeaders.length)
      .setValues(bodyValues);

    // Format angka & warna status per baris:
    // Merah = GR TIDAK ADA DI ESB | Ungu = SUDAH DI-PI (CEK DOBEL) | Kuning = HARGA BEDA | Biru = ONGKIR | Hijau = COCOK
    outSheet.getRange(startDataRow, 11, bodyValues.length, 4).setNumberFormat('#,##0');

    const rowBgColors = auditRows.map(function (a) {
      let bg = '#ffffff';
      if (a.status === 'GR TIDAK ADA DI ESB RAW') bg = '#fff5f5';
      else if (a.isAlreadyPi) bg = '#faf5ff';
      else if (a.status === 'HARGA BEDA (SELISIH)') bg = '#fefce8';
      else if (a.isOngkirDiff) bg = '#eff6ff';
      const arr = [];
      for (let c = 0; c < tableHeaders.length; c++) arr.push(bg);
      return arr;
    });
    outSheet.getRange(startDataRow, 1, bodyValues.length, tableHeaders.length).setBackgrounds(rowBgColors);

    const statusColors = auditRows.map(function (a) {
      if (a.status === 'GR TIDAK ADA DI ESB RAW') return ['#fee2e2'];
      if (a.isAlreadyPi) return ['#e9d5ff'];
      if (a.status === 'HARGA BEDA (SELISIH)') return ['#fef08a'];
      if (a.isOngkirDiff) return ['#bfdbfe'];
      if (a.status === 'COCOK (OK)') return ['#dcfce7'];
      return ['#ffedd5'];
    });
    const statusFontColors = auditRows.map(function (a) {
      if (a.status === 'GR TIDAK ADA DI ESB RAW') return ['#991b1b'];
      if (a.isAlreadyPi) return ['#6b21a8'];
      if (a.status === 'HARGA BEDA (SELISIH)') return ['#854d0e'];
      if (a.isOngkirDiff) return ['#1e3a8a'];
      if (a.status === 'COCOK (OK)') return ['#166534'];
      return ['#9a3412'];
    });
    outSheet
      .getRange(startDataRow, 1, bodyValues.length, 1)
      .setBackgrounds(statusColors)
      .setFontColors(statusFontColors)
      .setFontWeight('bold');
  }

  outSheet.setFrozenRows(tableHeaderRow);
  ss.setActiveSheet(outSheet);

  return JSON.parse(
    JSON.stringify({
      ok: true,
      outputSheetName: targetName,
      excelSheetName: excelSheetName,
      rawSheetName: rawSheetName,
      totalExcelRows: excelRows.length,
      totalRawGrUnique: totalRawGrUnique,
      totalAuditRows: auditRows.length,
      counts: counts,
      totalNominalExcel: Math.round(totalNominalExcel),
      totalNominalRawMatched: Math.round(totalNominalRawMatched),
      totalSelisihNominal: Math.round(totalSelisihNominal),
      totalNominalMissingExcel: Math.round(totalNominalMissingExcel)
    })
  );
}

