import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CSV_PATH = path.join(__dirname, 'data', 'tb_cie10.csv');

let entries = [];
let loadedAt = null;

function normalizeText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function cleanField(value) {
  let text = String(value || '').trim();
  if (text.startsWith('"') && text.endsWith('"') && text.length >= 2) {
    text = text.slice(1, -1).replace(/""/g, '"').trim();
  }
  return text.replace(/\u00a0/g, ' ').trim();
}

export function parseCie10Csv(csvContent) {
  const clean = String(csvContent || '').replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/);
  const parsed = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;
    const parts = line.split(';');
    if (parts.length < 3) continue;
    const idOrd = cleanField(parts[0]);
    const codigo = cleanField(parts[1]);
    const descripcion = cleanField(parts.slice(2).join(';'));
    if (i === 0 && (idOrd.toLowerCase() === 'id_ord' || codigo.toLowerCase() === 'codigo')) {
      continue;
    }
    if (!codigo || !descripcion) continue;
    parsed.push({
      idOrd,
      codigo,
      descripcion,
      codigoNorm: normalizeText(codigo),
      descripcionNorm: normalizeText(descripcion),
    });
  }
  return parsed;
}

export function loadCie10(filePath = DEFAULT_CSV_PATH) {
  if (!fs.existsSync(filePath)) {
    entries = [];
    loadedAt = null;
    return 0;
  }
  const content = fs.readFileSync(filePath, 'utf8');
  entries = parseCie10Csv(content);
  loadedAt = new Date().toISOString();
  return entries.length;
}

export function replaceCie10Csv(csvContent, filePath = DEFAULT_CSV_PATH) {
  const parsed = parseCie10Csv(csvContent);
  if (parsed.length === 0) {
    throw new Error('El archivo CSV no contiene filas CIE-10 válidas (formato esperado: id_ord;codigo;descripcion).');
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, csvContent, 'utf8');
  entries = parsed;
  loadedAt = new Date().toISOString();
  return entries.length;
}

export function getCie10Stats() {
  return { total: entries.length, loadedAt };
}

export function searchCie10(query, limit = 50) {
  const q = normalizeText(query);
  const max = Math.min(Math.max(Number(limit) || 50, 1), 200);
  if (!q) {
    return entries.slice(0, max).map(({ idOrd, codigo, descripcion }) => ({ idOrd, codigo, descripcion }));
  }

  const exact = [];
  const startsCode = [];
  const containsCode = [];
  const containsDesc = [];

  for (const item of entries) {
    if (item.codigoNorm === q) {
      exact.push(item);
    } else if (item.codigoNorm.startsWith(q)) {
      startsCode.push(item);
    } else if (item.codigoNorm.includes(q)) {
      containsCode.push(item);
    } else if (item.descripcionNorm.includes(q)) {
      containsDesc.push(item);
    }
    if (exact.length + startsCode.length >= max * 2 && containsCode.length + containsDesc.length >= max) {
      // Suficientes coincidencias de alta prioridad para responder rápido
    }
  }

  startsCode.sort((a, b) => a.codigoNorm.localeCompare(b.codigoNorm));
  const combined = [...exact, ...startsCode, ...containsCode, ...containsDesc].slice(0, max);
  return combined.map(({ idOrd, codigo, descripcion }) => ({ idOrd, codigo, descripcion }));
}
