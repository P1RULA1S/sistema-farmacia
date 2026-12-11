import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { DEFAULT_ROLES } from '../server/permissions.js';

const prisma = new PrismaClient();
const passwordHash = await bcrypt.hash('Msp2026!', 10);

for (const roleDef of DEFAULT_ROLES) {
  await prisma.role.upsert({
    where: { code: roleDef.code },
    update: {
      name: roleDef.name,
      description: roleDef.description,
      permissions: JSON.stringify(roleDef.permissions),
      isSystem: roleDef.isSystem,
      active: true,
    },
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

const accounts = [
  { username: 'admin', name: 'Administrador MSP', role: 'ADMIN' },
  { username: 'jefe', name: 'Jefe de Farmacia', role: 'JEFE_FARMACIA' },
  { username: 'ventanilla', name: 'Operador de Ventanilla', role: 'VENTANILLA' },
  { username: 'bodega', name: 'Responsable de Bodega', role: 'BODEGA' },
  {
    username: 'medico',
    name: 'Dra. Andrea Médica',
    role: 'MEDICO',
    professionalRegistry: 'REG-DEMO-001',
    establishment: 'Centro de Salud',
  },
];

const facility = await prisma.facility.upsert({
  where: { name: 'Centro de Salud' },
  update: {},
  create: { name: 'Centro de Salud' },
});

await prisma.user.updateMany({
  where: { facilityId: null },
  data: { facilityId: facility.id },
});
await prisma.medicine.updateMany({
  where: { facilityId: null },
  data: { facilityId: facility.id },
});

const medicines = [
  ['Aciclovir', 'Suspensión oral', '200 mg/5 mL', 'Frasco x 100 mL', 'AC-2604', '2027-12-31', 18, 74, 120],
  ['Aciclovir', 'Tableta', '400 mg', 'Caja x 70 tabletas', 'AC-2408', '2027-06-30', 24, 95, 160],
  ['Ácido acetilsalicílico', 'Tableta', '100 mg', 'Caja x 100 tabletas', 'AA-2511', '2028-04-30', 30, 210, 330],
  ['Ácido alendrónico', 'Tableta', '70 mg', 'Caja x 4 tabletas', 'AL-2502', '2027-11-30', 12, 46, 80],
  ['Ácido fólico', 'Tableta', '1 mg', 'Caja x 100 tabletas', 'AF-2510', '2028-02-29', 25, 182, 240],
  ['Ácido fusídico', 'Crema dérmica', '2 %', 'Tubo x 15 g', 'FU-2501', '2027-10-31', 10, 28, 54],
  ['Ácido tranexámico', 'Solución inyectable', '100 mg/mL', 'Ampolla x 5 mL', 'TR-2505', '2027-08-31', 12, 39, 72],
  ['Ácido valproico', 'Tableta', '500 mg', 'Caja x 30 tabletas', 'VA-2506', '2028-01-31', 20, 84, 125],
  ['Albendazol', 'Tableta', '400 mg', 'Caja x 100 tabletas', 'AB-2509', '2027-09-30', 18, 116, 190],
  ['Albendazol', 'Suspensión oral', '100 mg/5 mL', 'Frasco x 20 mL', 'AB-2512', '2027-12-31', 15, 58, 110],
  ['Alcohol', 'Solución tópica', '70 %', 'Frasco x 1 L', 'ALC-2503', '2028-03-31', 8, 24, 46],
  ['Alopurinol', 'Tableta', '300 mg', 'Caja x 30 tabletas', 'ALP-2507', '2027-07-31', 14, 63, 95],
];

for (const account of accounts) {
  await prisma.user.upsert({
    where: { username: account.username },
    update: {
      name: account.name,
      role: account.role,
      passwordHash,
      professionalRegistry: account.professionalRegistry || '',
      establishment: account.establishment || 'Centro de Salud',
      facilityId: facility.id,
    },
    create: { ...account, passwordHash, facilityId: facility.id },
  });
}

for (const [descripcion, formaFarmaceutica, concentracion, presentacion, lote, expiry, stockMinimo, pharmacyStock, warehouseStock] of medicines) {
  const found = await prisma.medicine.findFirst({ where: { descripcion, formaFarmaceutica, concentracion, lote } });
  let med = found;
  if (!found) {
    med = await prisma.medicine.create({
      data: {
        descripcion, formaFarmaceutica, concentracion, presentacion, lote,
        fechaCaducidad: new Date(`${expiry}T00:00:00.000Z`),
        stockMinimo, pharmacyStock, warehouseStock, facilityId: facility.id,
      },
    });
  } else if (found.facilityId !== facility.id) {
    med = await prisma.medicine.update({ where: { id: found.id }, data: { facilityId: facility.id } });
  }
  const existingBatch = await prisma.stockBatch.findFirst({ where: { medicineId: med.id } });
  if (!existingBatch && med.pharmacyStock > 0) {
    await prisma.stockBatch.create({
      data: {
        medicineId: med.id,
        facilityId: facility.id,
        lotNumber: med.lote || 'LOTE-INICIAL',
        receivedAt: med.createdAt,
        expiryDate: med.fechaCaducidad,
        initialQuantity: med.pharmacyStock,
        remainingQuantity: med.pharmacyStock,
        source: 'SEED',
        notes: 'Stock inicial del catálogo',
      },
    });
  }
}

console.log(`Datos iniciales listos: ${DEFAULT_ROLES.length} roles, ${accounts.length} usuarios y ${medicines.length} medicamentos.`);
await prisma.$disconnect();
