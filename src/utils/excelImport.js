function normalizeHeader(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function cellToPrimitive(cellValue) {
  if (cellValue == null) return '';
  if (typeof cellValue === 'object') {
    if (cellValue.error !== undefined) return '';
    if (cellValue.result !== undefined) return cellValue.result;
    if (cellValue.text !== undefined) return cellValue.text;
    if (Array.isArray(cellValue.richText)) return cellValue.richText.map((r) => r.text).join('');
    if (cellValue instanceof Date) return cellValue.toISOString().slice(0, 10);
    if (cellValue.formula !== undefined) return '';
  }
  return cellValue;
}

function parseCsvMatrix(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (!lines.length) return [];
  const first = lines[0];
  const sep = (first.split(';').length >= first.split(',').length) ? ';' : ',';
  return lines.map((line) => line.split(sep).map((cell) => cell.replace(/^"|"$/g, '').trim()));
}

function detectHeaderRow(matrix) {
  const limit = Math.min(matrix.length, 15);
  let bestIndex = 0;
  let bestScore = -1;
  for (let i = 0; i < limit; i += 1) {
    const rowNorm = matrix[i].map(normalizeHeader);
    let score = 0;
    if (rowNorm.some((c) => c.includes('DESCRIPCION') || c.includes('MEDICAMENTO'))) score += 5;
    if (rowNorm.some((c) => c.includes('FORMA FARMACEUTICA') || c.includes('FORMA'))) score += 3;
    if (rowNorm.some((c) => c.includes('CONCENTRACION'))) score += 3;
    if (rowNorm.some((c) => c.includes('PRESENTACION'))) score += 2;
    if (rowNorm.some((c) => c.includes('SALDO') || c.includes('FARMACIA') || c.includes('BODEGA') || c.includes('STOCK'))) score += 2;
    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }
  return bestIndex;
}

export function suggestColumnMapping(headers) {
  const normHeaders = headers.map((h) => normalizeHeader(h));
  const findCol = (patterns, exclude = []) => {
    for (const pat of patterns) {
      const idx = normHeaders.findIndex((h) => h && pat.test(h) && !exclude.some((ex) => ex.test(h)));
      if (idx !== -1) return headers[idx];
    }
    return '';
  };

  return {
    descripcion: findCol([/^DESCRIPCION/, /MEDICAMENTO/, /\bDCI\b/, /INSUMO/, /NOMBRE/, /PRODUCTO/]),
    forma_farmaceutica: findCol([/FORMA FARMACEUTICA/, /^FORMA$/]),
    concentracion: findCol([/CONCENTRACION/, /DOSIS/]),
    presentacion: findCol([/PRESENTACION/]),
    lote: findCol([/^LOTE/]),
    fecha_caducidad: findCol([/CADUCIDAD/, /VENCIMIENTO/, /EXPIR/]),
    stock_minimo: findCol([/STOCK MINIMO/, /MINIMO/]),
    pharmacyStock: findCol([
      /SALDO FINAL FARMACIA/, /SALDO FARMACIA/, /CONTEO DE FARMACIA/,
      /SALDO FIN DE MES/, /STOCK FARMACIA/, /PHARMACYSTOCK/, /^FARMACIA$/,
      /^CANTIDAD$/, /^EXISTENCIA/, /^STOCK$/,
    ], [/BODEGA/]),
    warehouseStock: findCol([
      /SALDO BODEGA/, /CONTEO DE BODEGA/, /STOCK BODEGA/, /WAREHOUSESTOCK/, /^BODEGA$/,
    ]),
  };
}

export async function loadSpreadsheetFile(file) {
  const name = String(file.name || '').toLowerCase();
  if (name.endsWith('.csv') || name.endsWith('.txt')) {
    const text = await file.text();
    const matrix = parseCsvMatrix(text);
    return {
      isCsv: true,
      sheetNames: ['CSV'],
      sheets: { CSV: matrix },
    };
  }

  const ExcelJS = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  if (!workbook.worksheets.length) {
    throw new Error('El libro Excel no contiene hojas.');
  }
  const sheets = {};
  const sheetNames = [];
  for (const ws of workbook.worksheets) {
    sheetNames.push(ws.name);
    const matrix = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const maxCol = Math.min(Math.max(ws.columnCount || 0, row.cellCount || 0, row.values.length || 0), 300);
      const arr = [];
      for (let c = 1; c <= maxCol; c += 1) {
        arr.push(cellToPrimitive(row.getCell(c).value));
      }
      matrix.push(arr);
    });
    sheets[ws.name] = matrix;
  }
  return { isCsv: false, sheetNames, sheets };
}

export function extractSheetPreview(matrix, customMapping = null) {
  if (!matrix || !matrix.length) {
    return { headers: [], mapping: {}, previewRows: [], validRecords: [], skippedCount: 0, headerRowIndex: 0 };
  }
  const headerRowIndex = detectHeaderRow(matrix);
  const rawHeaders = matrix[headerRowIndex] || [];
  const used = new Map();
  const headers = rawHeaders.map((cell, idx) => {
    const base = String(cell || '').trim() || `Columna ${idx + 1}`;
    const count = used.get(base) || 0;
    used.set(base, count + 1);
    return count === 0 ? base : `${base} (${count + 1})`;
  });

  const mapping = customMapping || suggestColumnMapping(headers);
  const colIndex = {};
  for (const [field, headerName] of Object.entries(mapping)) {
    colIndex[field] = headerName ? headers.indexOf(headerName) : -1;
  }

  const validRecords = [];
  const previewRows = [];
  let skippedCount = 0;

  for (let r = headerRowIndex + 1; r < matrix.length; r += 1) {
    const row = matrix[r] || [];
    const getVal = (field) => {
      const idx = colIndex[field];
      return idx >= 0 ? row[idx] : '';
    };
    const descripcion = String(getVal('descripcion') || '').trim();
    if (!descripcion || normalizeHeader(descripcion) === 'DESCRIPCION' || normalizeHeader(descripcion).startsWith('TOTAL')) {
      skippedCount += 1;
      continue;
    }

    const parseNum = (v) => {
      if (v === '' || v == null) return 0;
      const n = Number(String(v).replace(/,/g, '.'));
      return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
    };

    const rawExpiry = getVal('fecha_caducidad');
    let expiryIso = null;
    if (rawExpiry) {
      const d = new Date(rawExpiry);
      if (!Number.isNaN(d.getTime())) expiryIso = d.toISOString().slice(0, 10);
    }

    const record = {
      descripcion,
      forma_farmaceutica: String(getVal('forma_farmaceutica') || '').trim(),
      concentracion: String(getVal('concentracion') || '').trim(),
      presentacion: String(getVal('presentacion') || '').trim(),
      lote: String(getVal('lote') || '').trim(),
      fecha_caducidad: expiryIso,
      stock_minimo: parseNum(getVal('stock_minimo')),
      pharmacyStock: parseNum(getVal('pharmacyStock')),
      warehouseStock: parseNum(getVal('warehouseStock')),
    };
    validRecords.push(record);
    if (previewRows.length < 10) previewRows.push(record);
  }

  let validationError = '';
  if (!mapping.descripcion) {
    validationError = 'No se detectó una columna de Descripción o Medicamento en esta hoja.';
  } else if (!validRecords.length) {
    validationError = 'No se encontraron medicamentos válidos para importar en esta hoja.';
  }

  return {
    headerRowIndex,
    headers,
    mapping,
    previewRows,
    validRecords,
    skippedCount,
    validationError,
  };
}
