import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';
import { loadCie10, replaceCie10Csv, searchCie10, getCie10Stats } from './cie10.js';
import { ALL_PERMISSION_KEYS, DEFAULT_ROLES, PERMISSIONS_CATALOG, parsePermissions } from './permissions.js';
import { prescriptionPdf, dailyClosurePdf } from './pdfGenerator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distDir = path.resolve(__dirname, '..', 'dist');

export const app = express();
export const prisma = new PrismaClient();
const port = Number(process.env.PORT || 3001);
const jwtSecret = process.env.JWT_SECRET;

if (!jwtSecret || jwtSecret.length < 24) {
  throw new Error('Configura JWT_SECRET con al menos 24 caracteres en el archivo .env.');
}

app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

const rawOrigin = String(process.env.FRONTEND_ORIGIN || '').trim();
const corsOrigin = !rawOrigin || rawOrigin === '*'
  ? true
  : rawOrigin.split(',').map((o) => o.trim()).filter(Boolean);

app.use(cors({ origin: corsOrigin }));
app.use(express.json({ limit: '15mb' }));

async function getRoleProfile(roleCode) {
  const role = await prisma.role.findUnique({ where: { code: roleCode } });
  if (role && role.active) {
    return {
      code: role.code,
      name: role.name,
      permissions: role.code === 'ADMIN' ? [...ALL_PERMISSION_KEYS] : parsePermissions(role.permissions),
    };
  }
  const fallback = DEFAULT_ROLES.find((r) => r.code === roleCode);
  return {
    code: roleCode,
    name: fallback?.name || roleCode,
    permissions: fallback ? fallback.permissions : [],
  };
}

export async function ensureDefaultRolesAndBatches() {
  for (const roleDef of DEFAULT_ROLES) {
    await prisma.role.upsert({
      where: { code: roleDef.code },
      update: {},
      create: {
        code: roleDef.code,
        name: roleDef.name,
        description: roleDef.description,
        permissions: JSON.stringify(roleDef.permissions),
        isSystem: roleDef.isSystem,
        active: true,
      },
    });
  }

  const ventanillaRole = await prisma.role.findUnique({ where: { code: 'VENTANILLA' } });
  if (ventanillaRole) {
    const perms = parsePermissions(ventanillaRole.permissions);
    if (!perms.includes('inventory:import')) {
      await prisma.role.update({
        where: { id: ventanillaRole.id },
        data: { permissions: JSON.stringify([...perms, 'inventory:import']) },
      });
    }
  }

  const medsWithStock = await prisma.medicine.findMany({
    where: { pharmacyStock: { gt: 0 } },
    include: { batches: { select: { id: true }, take: 1 } },
  });
  for (const med of medsWithStock) {
    if (med.batches.length === 0) {
      await prisma.stockBatch.create({
        data: {
          medicineId: med.id,
          facilityId: med.facilityId || 1,
          lotNumber: med.lote || 'LOTE-INICIAL',
          receivedAt: med.createdAt,
          expiryDate: med.fechaCaducidad,
          initialQuantity: med.pharmacyStock,
          remainingQuantity: med.pharmacyStock,
          source: 'SEED',
          notes: 'Lote inicial migrado automáticamente para control FIFO',
        },
      });
    }
  }
}

async function authenticate(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  let claims;
  try {
    claims = jwt.verify(token, jwtSecret);
  } catch {
    return res.status(401).json({ error: 'Sesión inválida o vencida.' });
  }
  const user = await prisma.user.findUnique({
    where: { id: claims.id },
    include: { facility: { select: { name: true } } },
  });
  if (!user?.active) return res.status(401).json({ error: 'La cuenta está inactiva.' });
  const roleProfile = await getRoleProfile(user.role);
  req.user = {
    id: user.id,
    username: user.username,
    name: user.name,
    role: user.role,
    roleName: roleProfile.name,
    permissions: roleProfile.permissions,
    professionalRegistry: user.professionalRegistry,
    establishment: user.facility?.name || user.establishment,
    facilityId: user.facilityId,
  };
  next();
}

function hasPermission(user, ...required) {
  if (!user) return false;
  if (user.role === 'ADMIN') return true;
  const set = new Set(user.permissions || []);
  return required.some((perm) => set.has(perm));
}

function requirePermission(...perms) {
  return (req, res, next) => {
    if (!hasPermission(req.user, ...perms)) {
      return res.status(403).json({ error: 'No tienes permisos suficientes para esta operación.' });
    }
    next();
  };
}

function asMedicine(medicine) {
  return {
    ...medicine,
    fecha_caducidad: medicine.fechaCaducidad,
    forma_farmaceutica: medicine.formaFarmaceutica,
    stock_minimo: medicine.stockMinimo,
  };
}

async function audit(tx, userId, action, details) {
  await tx.auditLog.create({ data: { userId, action, details } });
}

function safeErrorMessage(error, fallback) {
  const msg = String(error?.message || '').trim();
  if (!msg || /Invalid `prisma\.|PrismaClient|invocation:|Unique constraint/i.test(msg)) {
    console.error('[Error controlado]', error);
    return fallback;
  }
  return msg;
}

async function consumeFifoBatches(tx, medicineId, facilityId, quantityToConsume, fallbackMedicine) {
  let remaining = quantityToConsume;
  const batches = await tx.stockBatch.findMany({
    where: { medicineId, remainingQuantity: { gt: 0 } },
    orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
  });

  const allocations = [];
  for (const batch of batches) {
    if (remaining <= 0) break;
    const take = Math.min(batch.remainingQuantity, remaining);
    const updated = await tx.stockBatch.updateMany({
      where: { id: batch.id, remainingQuantity: { gte: take } },
      data: { remainingQuantity: { decrement: take } },
    });
    if (updated.count !== 1) {
      throw new Error(`Conflicto de concurrencia al descontar lote ${batch.lotNumber}.`);
    }
    allocations.push({
      batchId: batch.id,
      lotNumber: batch.lotNumber,
      receivedAt: batch.receivedAt,
      expiryDate: batch.expiryDate,
      quantity: take,
    });
    remaining -= take;
  }

  // Fallback si existía stock sin lote registrado
  if (remaining > 0 && fallbackMedicine && fallbackMedicine.pharmacyStock >= quantityToConsume) {
    const autoBatch = await tx.stockBatch.create({
      data: {
        medicineId,
        facilityId,
        lotNumber: fallbackMedicine.lote || 'LOTE-AJUSTE',
        receivedAt: fallbackMedicine.createdAt || new Date(),
        expiryDate: fallbackMedicine.fechaCaducidad || null,
        initialQuantity: remaining,
        remainingQuantity: 0,
        source: 'AUTO_SYNC',
        notes: 'Lote regularizado automáticamente durante despacho FIFO',
      },
    });
    allocations.push({
      batchId: autoBatch.id,
      lotNumber: autoBatch.lotNumber,
      receivedAt: autoBatch.receivedAt,
      expiryDate: autoBatch.expiryDate,
      quantity: remaining,
    });
    remaining = 0;
  }

  if (remaining > 0) {
    throw new Error(`Saldo insuficiente en lotes FIFO para ${fallbackMedicine?.descripcion || 'el medicamento'}.`);
  }
  return allocations;
}

app.get('/api/health', (_req, res) => res.json({ status: 'ok', cie10: getCie10Stats() }));

app.post('/api/auth/login', async (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const user = await prisma.user.findUnique({
    where: { username },
    include: { facility: { select: { name: true } } },
  });
  if (!user || !user.active || !(await bcrypt.compare(password, user.passwordHash))) {
    return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
  }
  const roleProfile = await getRoleProfile(user.role);
  const payload = {
    id: user.id,
    username: user.username,
    name: user.name,
    role: user.role,
    roleName: roleProfile.name,
    permissions: roleProfile.permissions,
    professionalRegistry: user.professionalRegistry,
    establishment: user.facility?.name || user.establishment,
    facilityId: user.facilityId,
  };
  const token = jwt.sign(
    { id: user.id, username: user.username, role: user.role, facilityId: user.facilityId },
    jwtSecret,
    { expiresIn: '8h' },
  );
  res.json({ token, user: payload });
});

app.get('/api/auth/me', authenticate, async (req, res) => {
  res.json({ user: req.user });
});

// ==================== CIE-10 ====================
app.get('/api/cie10', authenticate, (req, res) => {
  const q = String(req.query.q || '');
  const limit = Number(req.query.limit || 50);
  const results = searchCie10(q, limit);
  res.json({ ...getCie10Stats(), results });
});

app.post('/api/cie10/upload', authenticate, requirePermission('inventory:import', 'roles:manage'), async (req, res) => {
  try {
    const csvContent = String(req.body?.csvContent || '');
    const count = replaceCie10Csv(csvContent);
    await prisma.auditLog.create({
      data: { userId: req.user.id, action: 'ACTUALIZACIÓN CIE-10', details: `${count} códigos CIE-10 cargados` },
    });
    res.json({ total: count });
  } catch (error) {
    res.status(400).json({ error: error.message || 'No se pudo procesar el archivo CIE-10.' });
  }
});

// ==================== ROLES Y PERMISOS ====================
app.get('/api/roles', authenticate, requirePermission('roles:view', 'users:view'), async (_req, res) => {
  const rolesList = await prisma.role.findMany({ orderBy: [{ isSystem: 'desc' }, { name: 'asc' }] });
  res.json({
    permissionsCatalog: PERMISSIONS_CATALOG,
    roles: rolesList.map((r) => ({ ...r, permissions: parsePermissions(r.permissions) })),
  });
});

app.post('/api/roles', authenticate, requirePermission('roles:manage'), async (req, res) => {
  const rawCode = String(req.body?.code || '').trim().toUpperCase().replace(/\s+/g, '_');
  const name = String(req.body?.name || '').trim();
  const description = String(req.body?.description || '').trim();
  const rawPerms = Array.isArray(req.body?.permissions) ? req.body.permissions : [];
  const validPerms = [...new Set(rawPerms.filter((p) => ALL_PERMISSION_KEYS.includes(p)))];

  if (!/^[A-Z0-9_]{3,32}$/.test(rawCode) || name.length < 3) {
    return res.status(400).json({ error: 'Código de rol inválido (3-32 caracteres A-Z, 0-9, _) o nombre muy corto.' });
  }
  if (validPerms.length === 0) {
    return res.status(400).json({ error: 'Selecciona al menos un permiso para el rol.' });
  }
  try {
    const created = await prisma.role.create({
      data: { code: rawCode, name, description, permissions: JSON.stringify(validPerms), isSystem: false, active: true },
    });
    await prisma.auditLog.create({
      data: { userId: req.user.id, action: 'CREACIÓN DE ROL', details: `${rawCode} (${name}): ${validPerms.length} permisos` },
    });
    res.status(201).json({ ...created, permissions: validPerms });
  } catch (error) {
    if (error.code === 'P2002') return res.status(409).json({ error: 'Ya existe un rol con ese código.' });
    throw error;
  }
});

app.put('/api/roles/:id', authenticate, requirePermission('roles:manage'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Identificador de rol inválido.' });
  const existing = await prisma.role.findUnique({ where: { id } });
  if (!existing) return res.status(404).json({ error: 'Rol no encontrado.' });

  const name = String(req.body?.name ?? existing.name).trim();
  const description = String(req.body?.description ?? existing.description).trim();
  const active = req.body?.active !== undefined ? Boolean(req.body.active) : existing.active;
  const rawPerms = Array.isArray(req.body?.permissions) ? req.body.permissions : parsePermissions(existing.permissions);
  const validPerms = existing.code === 'ADMIN'
    ? [...ALL_PERMISSION_KEYS]
    : [...new Set(rawPerms.filter((p) => ALL_PERMISSION_KEYS.includes(p)))];

  if (name.length < 3 || validPerms.length === 0) {
    return res.status(400).json({ error: 'El rol debe tener un nombre válido y al menos un permiso.' });
  }
  if (existing.code === 'ADMIN' && !active) {
    return res.status(400).json({ error: 'El rol ADMIN no puede desactivarse.' });
  }

  const updated = await prisma.role.update({
    where: { id },
    data: { name, description, active, permissions: JSON.stringify(validPerms) },
  });
  await prisma.auditLog.create({
    data: { userId: req.user.id, action: 'EDICIÓN DE ROL', details: `${updated.code} (${updated.name}): ${validPerms.length} permisos` },
  });
  res.json({ ...updated, permissions: validPerms });
});

// ==================== INVENTARIO Y FIFO ====================
app.get('/api/medicines', authenticate, requirePermission('inventory:view', 'prescriptions:create', 'prescriptions:view'), async (req, res) => {
  const canSeeStock = hasPermission(req.user, 'inventory:view', 'prescriptions:validate', 'prescriptions:dispatch', 'count:view', 'warehouse:receive');
  const medicines = await prisma.medicine.findMany({
    where: { facilityId: req.user.facilityId },
    include: canSeeStock
      ? {
          batches: {
            where: { remainingQuantity: { gt: 0 } },
            orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
          },
        }
      : undefined,
    orderBy: { descripcion: 'asc' },
  });
  res.json(medicines.map((medicine) => {
    const record = asMedicine(medicine);
    if (!canSeeStock) {
      record.inStock = medicine.pharmacyStock > 0;
      delete record.pharmacyStock;
      delete record.warehouseStock;
      delete record.stockMinimo;
      delete record.stock_minimo;
      delete record.batches;
    }
    return record;
  }));
});

app.get('/api/medicines/:id/batches', authenticate, requirePermission('inventory:view', 'prescriptions:validate'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Identificador inválido.' });
  const medicine = await prisma.medicine.findFirst({ where: { id, facilityId: req.user.facilityId } });
  if (!medicine) return res.status(404).json({ error: 'Medicamento no encontrado.' });
  const batches = await prisma.stockBatch.findMany({
    where: { medicineId: id },
    orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
  });
  res.json({ medicine: asMedicine(medicine), batches });
});

app.post('/api/medicines/import', authenticate, requirePermission('inventory:import'), async (req, res) => {
  if (!Array.isArray(req.body?.medicines) || req.body.medicines.length > 5000) {
    return res.status(400).json({ error: 'El archivo debe incluir hasta 5.000 filas de medicamentos.' });
  }
  const records = req.body.medicines;
  if (records.length === 0) {
    return res.status(400).json({ error: 'No se encontraron filas de medicamentos para importar.' });
  }

  try {
    const makeKey = (d, f, c, l) => `${d.toLowerCase()}|${f.toLowerCase()}|${c.toLowerCase()}|${l.toLowerCase()}`;
    const incomingByKey = new Map();
    let skipped = 0;

    for (const row of records) {
      const descripcion = String(row.descripcion || '').trim();
      if (!descripcion) {
        skipped += 1;
        continue;
      }
      const formaFarmaceutica = String(row.forma_farmaceutica || '').trim();
      const concentracion = String(row.concentracion || '').trim();
      const lote = String(row.lote || '').trim();
      const presentacion = String(row.presentacion || '').trim();
      const stockMinimo = Math.max(0, Math.round(Number(row.stock_minimo || 0)));
      const pharmacyStock = Math.max(0, Math.round(Number(row.pharmacyStock ?? row.stock_farmacia ?? 0)));
      const warehouseStock = Math.max(0, Math.round(Number(row.warehouseStock ?? row.stock_bodega ?? 0)));
      const fechaCaducidad = row.fecha_caducidad ? new Date(row.fecha_caducidad) : null;

      if (![stockMinimo, pharmacyStock, warehouseStock].every(Number.isFinite)
        || (fechaCaducidad && Number.isNaN(fechaCaducidad.getTime()))) {
        return res.status(400).json({ error: `Datos inválidos para ${descripcion}.` });
      }

      const key = makeKey(descripcion, formaFarmaceutica, concentracion, lote);
      const prev = incomingByKey.get(key);
      if (prev) skipped += 1;
      incomingByKey.set(key, {
        descripcion,
        formaFarmaceutica,
        concentracion,
        lote,
        presentacion: presentacion || prev?.presentacion || '',
        stockMinimo,
        pharmacyStock,
        warehouseStock,
        fechaCaducidad: fechaCaducidad || prev?.fechaCaducidad || null,
      });
    }

    if (incomingByKey.size === 0) {
      return res.status(400).json({ error: 'No se encontraron medicamentos válidos para importar.' });
    }

    const result = await prisma.$transaction(async (tx) => {
      const existingList = await tx.medicine.findMany({
        where: { facilityId: req.user.facilityId },
      });
      const existingMap = new Map(
        existingList.map((m) => [makeKey(m.descripcion, m.formaFarmaceutica, m.concentracion, m.lote), m]),
      );

      let created = 0;
      let updated = 0;
      const now = new Date();

      for (const item of incomingByKey.values()) {
        const key = makeKey(item.descripcion, item.formaFarmaceutica, item.concentracion, item.lote);
        const existing = existingMap.get(key);

        if (existing && Number.isInteger(existing.id)) {
          const deltaPharmacy = item.pharmacyStock - existing.pharmacyStock;
          const updatedMed = await tx.medicine.update({
            where: { id: existing.id },
            data: {
              presentacion: item.presentacion || existing.presentacion,
              stockMinimo: item.stockMinimo,
              pharmacyStock: item.pharmacyStock,
              warehouseStock: item.warehouseStock,
              fechaCaducidad: item.fechaCaducidad || existing.fechaCaducidad,
            },
          });
          existingMap.set(key, updatedMed);
          if (deltaPharmacy > 0) {
            await tx.stockBatch.create({
              data: {
                medicineId: existing.id,
                facilityId: req.user.facilityId,
                lotNumber: item.lote || existing.lote || `IMP-${Date.now()}`,
                receivedAt: now,
                expiryDate: item.fechaCaducidad || existing.fechaCaducidad,
                initialQuantity: deltaPharmacy,
                remainingQuantity: deltaPharmacy,
                source: 'IMPORT',
                notes: 'Incremento por carga masiva Excel',
              },
            });
          }
          updated += 1;
        } else {
          const createdMed = await tx.medicine.create({
            data: {
              descripcion: item.descripcion,
              formaFarmaceutica: item.formaFarmaceutica,
              concentracion: item.concentracion,
              presentacion: item.presentacion,
              lote: item.lote,
              fechaCaducidad: item.fechaCaducidad,
              stockMinimo: item.stockMinimo,
              pharmacyStock: item.pharmacyStock,
              warehouseStock: item.warehouseStock,
              facilityId: req.user.facilityId,
            },
          });
          existingMap.set(key, createdMed);
          if (item.pharmacyStock > 0) {
            await tx.stockBatch.create({
              data: {
                medicineId: createdMed.id,
                facilityId: req.user.facilityId,
                lotNumber: item.lote || `IMP-${createdMed.id}`,
                receivedAt: now,
                expiryDate: item.fechaCaducidad,
                initialQuantity: item.pharmacyStock,
                remainingQuantity: item.pharmacyStock,
                source: 'IMPORT',
                notes: 'Ingreso inicial por carga masiva Excel',
              },
            });
          }
          created += 1;
        }
      }

      const imported = created + updated;
      await audit(tx, req.user.id, 'IMPORTACIÓN DE CATÁLOGO', `${imported} medicamentos procesados (${created} nuevos, ${updated} actualizados)`);
      return { imported, created, updated, skipped };
    }, { maxWait: 20000, timeout: 60000 });
    res.json(result);
  } catch (error) {
    res.status(400).json({ error: safeErrorMessage(error, 'No se pudo importar el archivo de medicamentos. Verifica las columnas e inténtalo de nuevo.') });
  }
});

// ==================== MOVIMIENTOS (FIFO) ====================
app.get('/api/movements', authenticate, requirePermission('inventory:view', 'kardex:view', 'dispense:view'), async (req, res) => {
  const since = req.query.since ? new Date(String(req.query.since)) : new Date(Date.now() - 31 * 86400000);
  if (Number.isNaN(since.getTime())) return res.status(400).json({ error: 'Fecha de consulta inválida.' });
  const movements = await prisma.movement.findMany({
    where: { createdAt: { gte: since }, medicine: { is: { facilityId: req.user.facilityId } } },
    include: { medicine: true, user: { select: { name: true } } },
    orderBy: { createdAt: 'desc' },
    take: 2000,
  });
  res.json(movements);
});

app.post('/api/movements', authenticate, requirePermission('inventory:create', 'warehouse:receive', 'warehouse:transfer', 'warehouse:issue', 'count:create'), async (req, res) => {
  const {
    medicineId, type, quantity, shift = '', area = '', notes = '', recipeNo = '',
    lotNumber = '', expiryDate = null, receivedAt = null,
  } = req.body || {};

  if (type === 'DISPENSING') {
    return res.status(403).json({ error: 'Los egresos se registran únicamente al despachar una receta verificada.' });
  }
  const typePermMap = {
    RECEIPT: ['inventory:create', 'warehouse:receive'],
    WAREHOUSE_TO_PHARMACY: ['warehouse:transfer', 'inventory:create'],
    WAREHOUSE_ISSUE: ['warehouse:issue'],
    COUNT_ADJUSTMENT: ['count:create'],
  };
  if (!typePermMap[type] || !hasPermission(req.user, ...typePermMap[type])) {
    return res.status(403).json({ error: 'No tienes permiso para registrar este tipo de movimiento.' });
  }

  const id = Number(medicineId);
  const amount = Number(quantity);
  if (!Number.isInteger(id) || !Number.isInteger(amount) || (type === 'COUNT_ADJUSTMENT' ? amount < 0 : amount <= 0)) {
    return res.status(400).json({ error: 'Completa el medicamento, el tipo de movimiento y una cantidad válida.' });
  }
  if (type === 'COUNT_ADJUSTMENT' && !String(notes).trim()) {
    return res.status(400).json({ error: 'La observación es obligatoria para guardar el conteo físico.' });
  }

  const parsedReceivedAt = receivedAt ? new Date(receivedAt) : new Date();
  const parsedExpiry = expiryDate ? new Date(expiryDate) : null;
  if (Number.isNaN(parsedReceivedAt.getTime()) || (parsedExpiry && Number.isNaN(parsedExpiry.getTime()))) {
    return res.status(400).json({ error: 'Fecha de recepción o caducidad inválida.' });
  }

  try {
    const movement = await prisma.$transaction(async (tx) => {
      const medicine = await tx.medicine.findFirst({ where: { id, facilityId: req.user.facilityId } });
      if (!medicine) throw new Error('Medicamento no encontrado.');
      let updated;
      let delta = amount;
      let createdBatchId = null;
      const finalLot = String(lotNumber || medicine.lote || `LOT-${Date.now().toString().slice(-6)}`).trim();

      if (type === 'RECEIPT' || type === 'WAREHOUSE_TO_PHARMACY') {
        if (type === 'WAREHOUSE_TO_PHARMACY') {
          if (medicine.warehouseStock < amount) throw new Error('Saldo insuficiente en bodega.');
          updated = await tx.medicine.update({
            where: { id },
            data: { warehouseStock: { decrement: amount }, pharmacyStock: { increment: amount } },
          });
        } else {
          updated = await tx.medicine.update({
            where: { id },
            data: { pharmacyStock: { increment: amount } },
          });
        }
        const batch = await tx.stockBatch.create({
          data: {
            medicineId: id,
            facilityId: req.user.facilityId,
            lotNumber: finalLot,
            receivedAt: parsedReceivedAt,
            expiryDate: parsedExpiry || medicine.fechaCaducidad,
            initialQuantity: amount,
            remainingQuantity: amount,
            source: type,
            notes: String(notes).trim(),
          },
        });
        createdBatchId = batch.id;
      } else if (type === 'WAREHOUSE_ISSUE') {
        if (medicine.warehouseStock < amount) throw new Error('Saldo insuficiente en bodega.');
        updated = await tx.medicine.update({ where: { id }, data: { warehouseStock: { decrement: amount } } });
      } else if (type === 'COUNT_ADJUSTMENT') {
        delta = amount - medicine.pharmacyStock;
        updated = await tx.medicine.update({ where: { id }, data: { pharmacyStock: amount } });
        if (delta > 0) {
          const batch = await tx.stockBatch.create({
            data: {
              medicineId: id,
              facilityId: req.user.facilityId,
              lotNumber: `AJUSTE-${Date.now().toString().slice(-5)}`,
              receivedAt: new Date(),
              expiryDate: medicine.fechaCaducidad,
              initialQuantity: delta,
              remainingQuantity: delta,
              source: 'COUNT_ADJUSTMENT',
              notes: String(notes).trim(),
            },
          });
          createdBatchId = batch.id;
        } else if (delta < 0) {
          await consumeFifoBatches(tx, id, req.user.facilityId, Math.abs(delta), medicine);
        }
      }

      const record = await tx.movement.create({
        data: {
          medicineId: id,
          userId: req.user.id,
          type,
          quantity: delta,
          shift: String(shift),
          area: String(area),
          notes: String(notes).trim(),
          recipeNo: String(recipeNo).trim(),
          lotNumber: finalLot,
          batchId: createdBatchId,
        },
        include: { medicine: true, user: { select: { name: true } } },
      });
      await audit(tx, req.user.id, type, `${medicine.descripcion}: ${amount} unidades (Lote ${finalLot}); saldo farmacia ${updated.pharmacyStock}`);
      return record;
    });
    res.status(201).json(movement);
  } catch (error) {
    res.status(400).json({ error: safeErrorMessage(error, 'No se pudo registrar el movimiento.') });
  }
});

// ==================== RECETAS, VERIFICACIÓN FÍSICA Y DESPACHO FIFO ====================
const prescriptionSelect = {
  id: true, establishment: true, facilityId: true, prescribedAt: true, service: true, recipeNo: true, validityDays: true,
  patientName: true, documentId: true, sex: true, medicalRecord: true, diseaseState: true,
  birthDate: true, age: true, cie10: true, weightKg: true, heightCm: true, hasAllergies: true,
  allergies: true, prescriberName: true, professionalRegistry: true, validatedBy: true,
  verifiedBy: true, warnings: true, shift: true, status: true, createdAt: true,
  verifiedAt: true, verificationNotes: true, dispatchedAt: true,
  createdBy: { select: { id: true, name: true, professionalRegistry: true } },
  verifiedByUser: { select: { id: true, name: true } },
  dispatchedBy: { select: { id: true, name: true } },
  items: {
    select: {
      id: true, medicineId: true, dose: true, frequencyHours: true, durationDays: true, route: true,
      quantity: true, quantityWords: true, schedule: true, physicalVerified: true, verifiedQuantity: true, batchAllocations: true,
      medicine: {
        select: {
          id: true, descripcion: true, formaFarmaceutica: true, concentracion: true,
          presentacion: true, lote: true, pharmacyStock: true,
        },
      },
    },
  },
};

function shiftToServiceName(shift) {
  if (shift === 'E') return 'Emergencia';
  if (shift === 'NOCHE') return 'Turno Nocturno';
  return 'Consulta Externa';
}

async function getNextRecipeNumber(client, facilityId) {
  const existing = await client.prescription.findMany({
    where: { facilityId },
    select: { recipeNo: true },
  });
  let maxNum = existing.length;
  for (const row of existing) {
    const match = String(row.recipeNo || '').trim().match(/(\d+)$/);
    if (match) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > maxNum) {
        maxNum = parsed;
      }
    }
  }
  return String(maxNum + 1).padStart(4, '0');
}

function prescriptionScope(user) {
  if (hasPermission(user, 'prescriptions:validate', 'prescriptions:dispatch', 'audit:view')) {
    return { facilityId: user.facilityId };
  }
  return { facilityId: user.facilityId, createdById: user.id };
}

app.get('/api/prescriptions/next-number', authenticate, requirePermission('prescriptions:create', 'prescriptions:view'), async (req, res) => {
  const nextRecipeNo = await getNextRecipeNumber(prisma, req.user.facilityId);
  res.json({ nextRecipeNo });
});

app.get('/api/prescriptions', authenticate, requirePermission('prescriptions:view', 'prescriptions:create', 'prescriptions:validate', 'prescriptions:dispatch'), async (req, res) => {
  const where = prescriptionScope(req.user);
  if (req.query.status && ['PENDING', 'VERIFIED', 'DISPATCHED'].includes(String(req.query.status))) {
    where.status = String(req.query.status);
  }
  const prescriptions = await prisma.prescription.findMany({
    where,
    select: prescriptionSelect,
    orderBy: { createdAt: 'desc' },
    take: 500,
  });
  res.json(prescriptions);
});

app.get('/api/prescriptions/:id', authenticate, requirePermission('prescriptions:view', 'prescriptions:create', 'prescriptions:validate', 'prescriptions:dispatch'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Identificador de receta inválido.' });
  const prescription = await prisma.prescription.findFirst({
    where: { id, ...prescriptionScope(req.user) },
    select: {
      ...prescriptionSelect,
      items: {
        select: {
          ...prescriptionSelect.items.select,
          medicine: {
            select: {
              id: true, descripcion: true, formaFarmaceutica: true, concentracion: true,
              presentacion: true, lote: true, pharmacyStock: true,
              batches: {
                where: { remainingQuantity: { gt: 0 } },
                orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
              },
            },
          },
        },
      },
    },
  });
  if (!prescription) return res.status(404).json({ error: 'No se encontró la receta solicitada.' });
  res.json(prescription);
});

app.post('/api/prescriptions', authenticate, requirePermission('prescriptions:create'), async (req, res) => {
  const input = req.body || {};
  const required = ['prescribedAt', 'patientName', 'documentId', 'sex',
    'medicalRecord', 'diseaseState', 'age', 'cie10', 'hasAllergies', 'shift'];
  if (required.some((key) => !String(input[key] ?? '').trim())
    || !Array.isArray(input.items) || input.items.length < 1 || input.items.length > 20) {
    return res.status(400).json({ error: 'Completa los datos obligatorios de la receta y al menos un medicamento.' });
  }
  const service = String(input.service || '').trim() || shiftToServiceName(input.shift);
  if (!['F', 'M'].includes(input.sex) || !['Agudo', 'Crónico'].includes(input.diseaseState)
    || !['SI', 'NO'].includes(input.hasAllergies)
    || (input.hasAllergies === 'SI' && !String(input.allergies || '').trim())
    || !['CE', 'E', 'NOCHE'].includes(input.shift)) {
    return res.status(400).json({ error: 'Revisa sexo, estado de enfermedad, alergias y turno de despacho.' });
  }
  const prescribedAt = new Date(`${input.prescribedAt}T00:00:00.000Z`);
  const validityDays = Number(input.validityDays || 3);
  if (Number.isNaN(prescribedAt.getTime()) || prescribedAt.getTime() > Date.now() + 86400000
    || !Number.isInteger(validityDays) || validityDays < 1 || validityDays > 30) {
    return res.status(400).json({ error: 'La fecha o vigencia de la receta no es válida.' });
  }
  for (const field of ['weightKg', 'heightCm']) {
    if (input[field] != null && input[field] !== '' && (!Number.isFinite(Number(input[field])) || Number(input[field]) < 0)) {
      return res.status(400).json({ error: 'El peso y la talla deben ser valores numéricos válidos.' });
    }
  }
  if (input.birthDate && Number.isNaN(new Date(`${input.birthDate}T00:00:00.000Z`).getTime())) {
    return res.status(400).json({ error: 'La fecha de nacimiento no es válida.' });
  }
  const expiry = new Date(prescribedAt);
  expiry.setUTCDate(expiry.getUTCDate() + validityDays);
  expiry.setUTCHours(23, 59, 59, 999);
  if (Date.now() > expiry.getTime()) return res.status(400).json({ error: 'La receta está vencida y no puede crearse.' });

  const items = input.items.map((item) => ({
    medicineId: Number(item.medicineId),
    dose: String(item.dose || '').trim(),
    frequencyHours: String(item.frequencyHours || '').trim(),
    durationDays: Number(item.durationDays),
    route: String(item.route || '').trim(),
    quantity: Number(item.quantity),
    quantityWords: String(item.quantityWords || '').trim(),
    schedule: String(item.schedule || '').trim(),
  }));
  if (items.some((item) => !Number.isInteger(item.medicineId) || !item.dose || !item.frequencyHours
    || !Number.isInteger(item.durationDays) || item.durationDays < 1 || !item.route
    || !Number.isInteger(item.quantity) || item.quantity < 1 || !item.quantityWords)) {
    return res.status(400).json({ error: 'Completa dosis, frecuencia, duración, vía y cantidades de cada medicamento.' });
  }

  try {
    const prescription = await prisma.$transaction(async (tx) => {
      const prescriber = await tx.user.findUnique({
        where: { id: req.user.id },
        include: { facility: { select: { name: true } } },
      });
      if (!prescriber?.active || !prescriber.facilityId || !prescriber.professionalRegistry.trim()) {
        throw new Error('La cuenta prescriptora debe estar activa, asociada a una unidad y tener registro profesional.');
      }
      for (const medicineId of new Set(items.map((item) => item.medicineId))) {
        const medicine = await tx.medicine.findFirst({ where: { id: medicineId, facilityId: prescriber.facilityId } });
        if (!medicine) throw new Error('Uno de los medicamentos seleccionados no existe.');
      }
      const recipeNo = String(input.recipeNo || '').trim() || await getNextRecipeNumber(tx, prescriber.facilityId);
      const record = await tx.prescription.create({
        data: {
          establishment: prescriber.facility?.name || prescriber.establishment,
          facilityId: prescriber.facilityId,
          prescribedAt,
          service,
          recipeNo,
          validityDays,
          patientName: String(input.patientName).trim(),
          documentId: String(input.documentId).trim(),
          sex: input.sex,
          medicalRecord: String(input.medicalRecord).trim(),
          diseaseState: input.diseaseState,
          birthDate: input.birthDate ? new Date(`${input.birthDate}T00:00:00.000Z`) : null,
          age: String(input.age).trim(),
          cie10: String(input.cie10).trim(),
          weightKg: input.weightKg === '' || input.weightKg == null ? null : Number(input.weightKg),
          heightCm: input.heightCm === '' || input.heightCm == null ? null : Number(input.heightCm),
          hasAllergies: input.hasAllergies,
          allergies: String(input.allergies || '').trim(),
          prescriberName: prescriber.name,
          professionalRegistry: prescriber.professionalRegistry,
          validatedBy: '',
          verifiedBy: '',
          warnings: String(input.warnings || '').trim(),
          shift: input.shift,
          status: 'PENDING',
          createdById: prescriber.id,
          items: { create: items },
        },
        include: { items: { include: { medicine: true } }, createdBy: { select: { name: true } }, facility: { select: { name: true } } },
      });
      const pdfData = await prescriptionPdf(record);
      await tx.prescription.update({ where: { id: record.id }, data: { pdfData } });
      await audit(tx, prescriber.id, 'CREACIÓN DE RECETA', `${record.recipeNo} · pendiente de verificación física en ${prescriber.establishment}`);
      const { pdfData: _pdf, ...response } = record;
      return { ...response, status: 'PENDING' };
    });
    res.status(201).json(prescription);
  } catch (error) {
    if (error.code === 'P2002') return res.status(409).json({ error: 'El número de receta ya está registrado.' });
    res.status(400).json({ error: safeErrorMessage(error, 'No se pudo registrar la receta.') });
  }
});

// Paso obligatorio de verificación física en Farmacia antes de despachar
app.post('/api/prescriptions/:id/verify', authenticate, requirePermission('prescriptions:validate'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Identificador de receta inválido.' });
  const itemChecks = Array.isArray(req.body?.items) ? req.body.items : [];
  const verificationNotes = String(req.body?.notes || '').trim();

  try {
    const updated = await prisma.$transaction(async (tx) => {
      const prescription = await tx.prescription.findFirst({
        where: { id, facilityId: req.user.facilityId },
        include: { items: { include: { medicine: { include: { batches: { where: { remainingQuantity: { gt: 0 } } } } } } } },
      });
      if (!prescription) throw new Error('No se encontró la receta solicitada.');
      if (prescription.status !== 'PENDING') throw new Error('Solo pueden verificarse recetas en estado PENDIENTE.');

      const expiry = new Date(prescription.prescribedAt);
      expiry.setUTCDate(expiry.getUTCDate() + prescription.validityDays);
      expiry.setUTCHours(23, 59, 59, 999);
      if (Date.now() > expiry.getTime()) throw new Error('La receta está vencida y no puede verificarse.');

      for (const item of prescription.items) {
        const check = itemChecks.find((c) => Number(c.itemId) === item.id);
        if (!check || check.physicalVerified !== true) {
          throw new Error(`Debes confirmar la verificación física de ${item.medicine.descripcion}.`);
        }
        const verifiedQty = Number(check.verifiedQuantity ?? item.quantity);
        if (!Number.isInteger(verifiedQty) || verifiedQty < item.quantity) {
          throw new Error(`La cantidad física confirmada de ${item.medicine.descripcion} es insuficiente.`);
        }
        if (item.medicine.pharmacyStock < item.quantity) {
          throw new Error(`Saldo en farmacia insuficiente para ${item.medicine.descripcion} (disponible: ${item.medicine.pharmacyStock}).`);
        }
        await tx.prescriptionItem.update({
          where: { id: item.id },
          data: { physicalVerified: true, verifiedQuantity: verifiedQty },
        });
      }

      const verifiedRecord = await tx.prescription.update({
        where: { id },
        data: {
          status: 'VERIFIED',
          verifiedBy: req.user.name,
          validatedBy: req.user.name,
          verifiedById: req.user.id,
          verifiedAt: new Date(),
          verificationNotes,
        },
        include: { items: { include: { medicine: true } }, createdBy: { select: { name: true } } },
      });

      const pdfData = await prescriptionPdf(verifiedRecord);
      await tx.prescription.update({ where: { id }, data: { pdfData } });
      await audit(tx, req.user.id, 'VERIFICACIÓN FÍSICA DE RECETA', `${prescription.recipeNo} · existencia física confirmada por ${req.user.name}`);
      const { pdfData: _pdf, ...clean } = verifiedRecord;
      return clean;
    });
    res.json(updated);
  } catch (error) {
    res.status(400).json({ error: safeErrorMessage(error, 'No se pudo completar la verificación física.') });
  }
});

// Despacho en Ventanilla: exige estado VERIFIED y descuenta FIFO
app.post('/api/prescriptions/:id/dispatch', authenticate, requirePermission('prescriptions:dispatch'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Identificador de receta inválido.' });
  try {
    const result = await prisma.$transaction(async (tx) => {
      const prescription = await tx.prescription.findFirst({
        where: { id, facilityId: req.user.facilityId },
        include: { items: { include: { medicine: true } } },
      });
      if (!prescription) throw new Error('No se encontró la receta solicitada.');
      if (prescription.status === 'PENDING') {
        throw new Error('Debes completar primero la verificación física en farmacia antes de entregar esta receta.');
      }
      if (prescription.status !== 'VERIFIED') {
        throw new Error('La receta ya fue despachada.');
      }

      const expiry = new Date(prescription.prescribedAt);
      expiry.setUTCDate(expiry.getUTCDate() + prescription.validityDays);
      expiry.setUTCHours(23, 59, 59, 999);
      if (Date.now() > expiry.getTime()) throw new Error('La receta está vencida y no puede despacharse.');

      for (const item of prescription.items) {
        if (!item.physicalVerified) {
          throw new Error(`El medicamento ${item.medicine.descripcion} no cuenta con verificación física confirmada.`);
        }
        const updatedMed = await tx.medicine.updateMany({
          where: { id: item.medicineId, facilityId: req.user.facilityId, pharmacyStock: { gte: item.quantity } },
          data: { pharmacyStock: { decrement: item.quantity } },
        });
        if (updatedMed.count !== 1) {
          throw new Error(`Saldo insuficiente de ${item.medicine.descripcion}.`);
        }

        const allocations = await consumeFifoBatches(tx, item.medicineId, req.user.facilityId, item.quantity, item.medicine);
        await tx.prescriptionItem.update({
          where: { id: item.id },
          data: { batchAllocations: JSON.stringify(allocations) },
        });

        for (const alloc of allocations) {
          await tx.movement.create({
            data: {
              medicineId: item.medicineId,
              userId: req.user.id,
              type: 'DISPENSING',
              quantity: alloc.quantity,
              shift: prescription.shift,
              area: prescription.service,
              notes: `Despacho FIFO de receta ${prescription.recipeNo} (Lote ${alloc.lotNumber})`,
              recipeNo: prescription.recipeNo,
              lotNumber: alloc.lotNumber,
              batchId: alloc.batchId,
            },
          });
        }
        const lotsSummary = allocations.map((a) => `${a.lotNumber} (${a.quantity})`).join(', ');
        await audit(tx, req.user.id, 'DESPACHO DE RECETA FIFO', `${prescription.recipeNo} · ${item.medicine.descripcion}: ${item.quantity} uds [${lotsSummary}]`);
      }

      const changed = await tx.prescription.updateMany({
        where: { id, facilityId: req.user.facilityId, status: 'VERIFIED' },
        data: { status: 'DISPATCHED', dispatchedAt: new Date(), dispatchedById: req.user.id },
      });
      if (changed.count !== 1) throw new Error('La receta ya fue procesada por otro usuario.');

      const full = await tx.prescription.findUnique({
        where: { id },
        include: { items: { include: { medicine: true } }, dispatchedBy: { select: { name: true } } },
      });
      const pdfData = await prescriptionPdf(full);
      await tx.prescription.update({ where: { id }, data: { pdfData } });
      const { pdfData: _pdf, ...clean } = full;
      return clean;
    });
    res.json(result);
  } catch (error) {
    res.status(400).json({ error: safeErrorMessage(error, 'No se pudo despachar la receta.') });
  }
});

app.get('/api/prescriptions/:id/pdf', authenticate, requirePermission('prescriptions:pdf', 'prescriptions:view'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Identificador de receta inválido.' });
  const prescription = await prisma.prescription.findFirst({
    where: { id, ...prescriptionScope(req.user) },
    include: { items: { include: { medicine: true } } },
  });
  if (!prescription) return res.status(404).json({ error: 'No se encontró la receta solicitada.' });
  const buffer = await prescriptionPdf(prescription);
  const filename = `receta-${prescription.recipeNo.replace(/[^a-zA-Z0-9._-]/g, '-')}.pdf`;
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${filename}"`, 'Cache-Control': 'private, no-store' });
  res.send(buffer);
});

app.get('/api/closure/pdf', authenticate, requirePermission('dispense:close', 'dispense:view'), async (req, res) => {
  const rawDate = String(req.query.date || '').trim();
  const baseDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate)
    ? new Date(`${rawDate}T00:00:00`)
    : new Date();
  if (Number.isNaN(baseDate.getTime())) {
    return res.status(400).json({ error: 'Fecha de cierre inválida.' });
  }
  const start = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate(), 0, 0, 0, 0);
  const end = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate(), 23, 59, 59, 999);
  const dateStr = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
  const dateLabel = start.toLocaleDateString('es-EC', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });

  const dayMovements = await prisma.movement.findMany({
    where: {
      createdAt: { gte: start, lte: end },
      type: { in: ['RECEIPT', 'WAREHOUSE_TO_PHARMACY', 'DISPENSING'] },
      medicine: { is: { facilityId: req.user.facilityId } },
    },
    include: {
      medicine: { select: { descripcion: true, concentracion: true } },
      user: { select: { name: true } },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });

  const dispensed = dayMovements.filter((m) => m.type === 'DISPENSING');
  const summary = {
    ce: dispensed.filter((m) => m.shift === 'CE').reduce((s, m) => s + m.quantity, 0),
    e: dispensed.filter((m) => m.shift === 'E').reduce((s, m) => s + m.quantity, 0),
    noche: dispensed.filter((m) => m.shift === 'NOCHE').reduce((s, m) => s + m.quantity, 0),
    ingresos: dayMovements.filter((m) => m.type === 'RECEIPT' || m.type === 'WAREHOUSE_TO_PHARMACY').reduce((s, m) => s + m.quantity, 0),
    totalDespachado: dispensed.reduce((s, m) => s + m.quantity, 0),
  };

  const buffer = await dailyClosurePdf({
    establishment: req.user.establishment,
    dateLabel,
    generatedBy: req.user.name,
    summary,
    movements: dayMovements,
  });

  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': `inline; filename="acta-cierre-diario-${dateStr}.pdf"`,
    'Cache-Control': 'private, no-store',
  });
  res.send(buffer);
});

// ==================== AUDITORÍA Y USUARIOS ====================
app.get('/api/audit', authenticate, requirePermission('audit:view'), async (req, res) => {
  const logs = await prisma.auditLog.findMany({
    where: { user: { is: { facilityId: req.user.facilityId } } },
    include: { user: { select: { name: true, username: true } } },
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  res.json(logs);
});

app.get('/api/users', authenticate, requirePermission('users:view', 'users:manage'), async (req, res) => {
  const [users, rolesList] = await Promise.all([
    prisma.user.findMany({
      where: { facilityId: req.user.facilityId },
      select: {
        id: true, username: true, name: true, role: true, active: true, createdAt: true,
        professionalRegistry: true, establishment: true, facilityId: true,
      },
      orderBy: { name: 'asc' },
    }),
    prisma.role.findMany({ select: { code: true, name: true } }),
  ]);
  const roleMap = new Map(rolesList.map((r) => [r.code, r.name]));
  res.json(users.map((u) => ({ ...u, roleName: roleMap.get(u.role) || u.role })));
});

app.post('/api/users', authenticate, requirePermission('users:manage'), async (req, res) => {
  const username = String(req.body?.username || '').trim().toLowerCase();
  const name = String(req.body?.name || '').trim();
  const password = String(req.body?.password || '');
  const roleCode = String(req.body?.role || '').trim().toUpperCase();
  const professionalRegistry = String(req.body?.professionalRegistry || '').trim();
  const establishment = req.user.establishment;

  const roleRecord = await prisma.role.findUnique({ where: { code: roleCode } });
  if (!roleRecord || !roleRecord.active) {
    return res.status(400).json({ error: 'El rol seleccionado no existe o está inactivo.' });
  }
  const rolePerms = parsePermissions(roleRecord.permissions);
  const needsRegistry = roleCode === 'MEDICO' || rolePerms.includes('prescriptions:create');

  if (!/^[a-z0-9._-]{3,30}$/.test(username) || name.length < 3 || password.length < 10
    || Buffer.byteLength(password, 'utf8') > 72 || !establishment
    || (needsRegistry && !professionalRegistry)) {
    return res.status(400).json({ error: 'Revisa usuario, nombre, rol, registro profesional (si prescribe) y contraseña (10 a 72 bytes).' });
  }
  try {
    const user = await prisma.user.create({
      data: {
        username, name, role: roleCode, professionalRegistry, establishment, facilityId: req.user.facilityId,
        passwordHash: await bcrypt.hash(password, 10),
      },
      select: {
        id: true, username: true, name: true, role: true, active: true,
        professionalRegistry: true, establishment: true, facilityId: true, createdAt: true,
      },
    });
    await prisma.auditLog.create({ data: { userId: req.user.id, action: 'CREACIÓN DE USUARIO', details: `Cuenta ${username} (${roleCode})` } });
    res.status(201).json({ ...user, roleName: roleRecord.name });
  } catch (error) {
    if (error.code === 'P2002') return res.status(409).json({ error: 'Ese nombre de usuario ya existe.' });
    throw error;
  }
});

app.put('/api/users/:id', authenticate, requirePermission('users:manage'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Identificador inválido.' });
  const existing = await prisma.user.findFirst({ where: { id, facilityId: req.user.facilityId } });
  if (!existing) return res.status(404).json({ error: 'Usuario no encontrado.' });

  const name = String(req.body?.name ?? existing.name).trim();
  const roleCode = String(req.body?.role ?? existing.role).trim().toUpperCase();
  const professionalRegistry = String(req.body?.professionalRegistry ?? existing.professionalRegistry).trim();
  const active = req.body?.active !== undefined ? Boolean(req.body.active) : existing.active;
  const password = req.body?.password ? String(req.body.password) : '';

  const roleRecord = await prisma.role.findUnique({ where: { code: roleCode } });
  if (!roleRecord || !roleRecord.active) {
    return res.status(400).json({ error: 'El rol seleccionado no existe o está inactivo.' });
  }
  if (existing.id === req.user.id && !active) {
    return res.status(400).json({ error: 'No puedes desactivar tu propia cuenta en sesión.' });
  }
  const rolePerms = parsePermissions(roleRecord.permissions);
  const needsRegistry = roleCode === 'MEDICO' || rolePerms.includes('prescriptions:create');
  if (name.length < 3 || (needsRegistry && !professionalRegistry)) {
    return res.status(400).json({ error: 'Completa el nombre y el registro profesional para perfiles prescriptores.' });
  }
  if (password && (password.length < 10 || Buffer.byteLength(password, 'utf8') > 72)) {
    return res.status(400).json({ error: 'La contraseña debe tener entre 10 y 72 bytes.' });
  }

  const data = { name, role: roleCode, professionalRegistry, active };
  if (password) data.passwordHash = await bcrypt.hash(password, 10);

  const updated = await prisma.user.update({
    where: { id },
    data,
    select: {
      id: true, username: true, name: true, role: true, active: true,
      professionalRegistry: true, establishment: true, facilityId: true, createdAt: true,
    },
  });
  await prisma.auditLog.create({
    data: { userId: req.user.id, action: 'EDICIÓN DE USUARIO', details: `Cuenta ${updated.username} (${roleCode}, ${active ? 'Activo' : 'Inactivo'})` },
  });
  res.json({ ...updated, roleName: roleRecord.name });
});

// ==================== DASHBOARD SINCRONIZADO ====================
app.get('/api/dashboard', authenticate, async (req, res) => {
  const since = new Date();
  since.setHours(0, 0, 0, 0);

  const scope = prescriptionScope(req.user);
  const isPrescriberOnly = !hasPermission(req.user, 'inventory:view', 'prescriptions:validate', 'prescriptions:dispatch');

  if (isPrescriberOnly) {
    const [recipesToday, activePrescriptions, pendingCount, verifiedCount, dispatchedTodayCount] = await Promise.all([
      prisma.prescription.count({ where: { ...scope, createdAt: { gte: since } } }),
      prisma.prescription.findMany({
        where: { ...scope, status: { in: ['PENDING', 'VERIFIED'] } },
        select: prescriptionSelect,
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      prisma.prescription.count({ where: { ...scope, status: 'PENDING' } }),
      prisma.prescription.count({ where: { ...scope, status: 'VERIFIED' } }),
      prisma.prescription.count({ where: { ...scope, status: 'DISPATCHED', dispatchedAt: { gte: since } } }),
    ]);
    return res.json({
      recipesToday,
      pendingPrescriptionsCount: pendingCount,
      verifiedPrescriptionsCount: verifiedCount,
      dispatchedTodayCount,
      activePrescriptions,
      updatedAt: new Date().toISOString(),
    });
  }

  const [medicines, movementsToday, dispatchedTodayCount, pendingCount, verifiedCount, discrepancyCount, activePrescriptions] = await Promise.all([
    prisma.medicine.findMany({ where: { facilityId: req.user.facilityId } }),
    prisma.movement.findMany({
      where: { createdAt: { gte: since }, medicine: { is: { facilityId: req.user.facilityId } } },
      include: { medicine: { select: { descripcion: true, concentracion: true } }, user: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.prescription.count({ where: { facilityId: req.user.facilityId, status: 'DISPATCHED', dispatchedAt: { gte: since } } }),
    prisma.prescription.count({ where: { facilityId: req.user.facilityId, status: 'PENDING' } }),
    prisma.prescription.count({ where: { facilityId: req.user.facilityId, status: 'VERIFIED' } }),
    prisma.movement.count({ where: { createdAt: { gte: since }, type: 'COUNT_ADJUSTMENT', quantity: { not: 0 }, medicine: { is: { facilityId: req.user.facilityId } } } }),
    prisma.prescription.findMany({
      where: { facilityId: req.user.facilityId, status: { in: ['PENDING', 'VERIFIED'] } },
      select: prescriptionSelect,
      orderBy: { createdAt: 'desc' },
      take: 10,
    }),
  ]);

  const soon = new Date();
  soon.setDate(soon.getDate() + 90);
  const receiptsToday = movementsToday
    .filter((m) => m.type === 'RECEIPT' || m.type === 'WAREHOUSE_TO_PHARMACY')
    .reduce((sum, m) => sum + m.quantity, 0);
  const dispensedToday = movementsToday
    .filter((m) => m.type === 'DISPENSING')
    .reduce((sum, m) => sum + m.quantity, 0);

  const totalPharmacyStock = medicines.reduce((sum, item) => sum + item.pharmacyStock, 0);
  const totalWarehouseStock = medicines.reduce((sum, item) => sum + item.warehouseStock, 0);

  res.json({
    lowStock: medicines.filter((item) => item.pharmacyStock <= item.stockMinimo).length,
    expiring: medicines.filter((item) => item.fechaCaducidad && item.fechaCaducidad <= soon).length,
    recipesToday: dispatchedTodayCount,
    dispatchedTodayCount,
    pendingPrescriptionsCount: pendingCount,
    verifiedPrescriptionsCount: verifiedCount,
    discrepancies: discrepancyCount,
    receiptsToday,
    dispensedToday,
    totalPharmacyStock,
    totalWarehouseStock,
    totalUnits: totalPharmacyStock + totalWarehouseStock,
    medicinesInStockCount: medicines.filter((item) => item.pharmacyStock > 0).length,
    totalMedicines: medicines.length,
    byShift: ['CE', 'E', 'NOCHE'].map((shift) => ({
      shift,
      total: movementsToday.filter((item) => item.type === 'DISPENSING' && item.shift === shift).reduce((sum, item) => sum + item.quantity, 0),
    })),
    activePrescriptions,
    recentMovements: movementsToday.slice(0, 5),
    updatedAt: new Date().toISOString(),
  });
});

if (fs.existsSync(path.join(distDir, 'index.html'))) {
  app.use(express.static(distDir));
  app.get(/^(?!\/api).*/, (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ error: 'Ocurrió un error interno. Revisa los registros del servidor.' });
});

export async function initServer() {
  const cieCount = loadCie10();
  await ensureDefaultRolesAndBatches();
  return { cieCount };
}

if (process.env.DISABLE_AUTO_LISTEN !== '1') {
  initServer()
    .then(({ cieCount }) => {
      app.listen(port, '0.0.0.0', () => {
        console.log(`API de Farmacia MSP disponible en http://0.0.0.0:${port} (${cieCount} códigos CIE-10 cargados)`);
      });
    })
    .catch((err) => {
      console.error('Error al iniciar la API:', err);
      process.exit(1);
    });
}
