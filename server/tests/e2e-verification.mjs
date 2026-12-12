import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { calculateAgeYearsMonths, numberToSpanishWords } from '../../src/utils/prescriptionHelpers.js';
import { extractSheetPreview } from '../../src/utils/excelImport.js';

process.env.DISABLE_AUTO_LISTEN = '1';
const { app, prisma, initServer } = await import('../index.js');

const PORT = 3099;
const BASE = `http://127.0.0.1:${PORT}/api`;

async function request(path, token, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* binario o texto */ }
  return { status: res.status, headers: res.headers, json, text };
}

async function login(username, password = 'Msp2026!') {
  const res = await request('/auth/login', null, {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
  assert.equal(res.status, 200, `Login fallido para ${username}: ${res.text}`);
  return res.json;
}

const { cieCount } = await initServer();
const server = await new Promise((resolve) => {
  const s = app.listen(PORT, '127.0.0.1', () => resolve(s));
});

const cleanupIds = {
  prescriptionIds: [],
  medicineIds: [],
  userIds: [],
  roleIds: [],
};

try {
  console.log(`API de pruebas iniciada en ${BASE} (CIE-10 cargados: ${cieCount})`);

  // ==================== TEST 1: ROLES Y USUARIOS ====================
  const adminSession = await login('admin');
  const jefeSession = await login('jefe');
  const ventanillaSession = await login('ventanilla');
  const medicoSession = await login('medico');
  const bodegaSession = await login('bodega');
  assert.ok(adminSession.token && jefeSession.token && ventanillaSession.token && medicoSession.token && bodegaSession.token);
  console.log('✓ Test 1A: Login exitoso para los 5 roles base (ADMIN, JEFE_FARMACIA, VENTANILLA, MEDICO, BODEGA)');

  const newRoleRes = await request('/roles', adminSession.token, {
    method: 'POST',
    body: JSON.stringify({
      code: 'SUPERVISOR_QA',
      name: 'Supervisor QA',
      description: 'Rol de prueba granular',
      permissions: ['dashboard:view', 'prescriptions:view', 'prescriptions:validate'],
    }),
  });
  assert.equal(newRoleRes.status, 201, `Error creando rol: ${newRoleRes.text}`);
  cleanupIds.roleIds.push(newRoleRes.json.id);

  const newUserRes = await request('/users', adminSession.token, {
    method: 'POST',
    body: JSON.stringify({
      username: 'supervisor_qa',
      name: 'Supervisor QA Test',
      password: 'PasswordQA2026!',
      role: 'SUPERVISOR_QA',
    }),
  });
  assert.equal(newUserRes.status, 201, `Error creando usuario: ${newUserRes.text}`);
  cleanupIds.userIds.push(newUserRes.json.id);

  const editUserRes = await request(`/users/${newUserRes.json.id}`, adminSession.token, {
    method: 'PUT',
    body: JSON.stringify({ name: 'Supervisor QA Editado', role: 'SUPERVISOR_QA', active: true }),
  });
  assert.equal(editUserRes.status, 200);
  assert.equal(editUserRes.json.name, 'Supervisor QA Editado');

  const supSession = await login('supervisor_qa', 'PasswordQA2026!');
  const supAllowed = await request('/prescriptions', supSession.token);
  assert.equal(supAllowed.status, 200);
  const supDenied = await request('/roles', supSession.token, {
    method: 'POST',
    body: JSON.stringify({ code: 'NO_PERM', name: 'No', permissions: ['dashboard:view'] }),
  });
  assert.equal(supDenied.status, 403);
  console.log('✓ Test 1B: Creación/edición de roles granulares, usuarios y control de permisos 200/403 verificado');

  // ==================== TEST 2: BUSCADOR CIE-10 CSV ====================
  const cieRes = await request('/cie10?q=z&limit=30', medicoSession.token);
  assert.equal(cieRes.status, 200);
  assert.ok(cieRes.json.total >= 14400, `Se esperaban >= 14400 códigos CIE-10, hay ${cieRes.json.total}`);
  assert.ok(cieRes.json.results.length > 0, 'La búsqueda "z" debe devolver resultados');
  assert.ok(cieRes.json.results.some((r) => r.codigo.startsWith('Z')), 'Debe incluir códigos iniciados en Z');
  console.log(`✓ Test 2: Catálogo CIE-10 (${cieRes.json.total} códigos) y búsqueda "z" (${cieRes.json.results.length} resultados, primero: ${cieRes.json.results[0].codigo}) verificados`);

  // ==================== TEST 3: HELPERS + FLUJO DOCTOR ====================
  const ageCalc = calculateAgeYearsMonths('1990-06-15', new Date('2026-12-10T12:00:00Z'));
  assert.equal(ageCalc.years, 36);
  assert.equal(ageCalc.months, 5);
  assert.equal(numberToSpanishWords(14), 'catorce');

  const medsRes = await request('/medicines', medicoSession.token);
  assert.equal(medsRes.status, 200);
  assert.ok(medsRes.json.length > 0);
  const firstMed = medsRes.json[0];

  const todayIso = new Date().toISOString().slice(0, 10);
  const docCedula = '1712345678';
  const rx1Res = await request('/prescriptions', medicoSession.token, {
    method: 'POST',
    body: JSON.stringify({
      prescribedAt: todayIso,
      service: 'Consulta Externa',
      recipeNo: 'Receta 1',
      validityDays: 3,
      patientName: 'Juan Pérez QA',
      documentId: docCedula,
      medicalRecord: docCedula,
      sex: 'M',
      diseaseState: 'Agudo',
      birthDate: '1990-06-15',
      age: ageCalc.label,
      cie10: 'Z000 - Examen médico general',
      weightKg: 72.5,
      heightCm: 174,
      hasAllergies: 'NO',
      warnings: 'Tomar con abundante agua.',
      shift: 'CE',
      items: [{
        medicineId: firstMed.id,
        dose: '10 mL',
        frequencyHours: '8',
        durationDays: 5,
        route: 'Oral',
        quantity: 2,
        quantityWords: 'dos',
        schedule: 'Mañana, Noche',
      }],
    }),
  });
  assert.equal(rx1Res.status, 201, `Error creando Receta 1: ${rx1Res.text}`);
  assert.equal(rx1Res.json.validityDays, 3);
  assert.equal(rx1Res.json.status, 'PENDING');
  cleanupIds.prescriptionIds.push(rx1Res.json.id);
  console.log('✓ Test 3: Flujo Doctor (edad años/meses, cédula->HC, validez 3 días, CIE-10, "Receta 1") verificado');

  // ==================== TEST 4: CARGA MASIVA EXCEL KARDEX ====================
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet('ENERO 2026').addRow(['Hoja enero']);
  const nov = wb.addWorksheet('NOVIEMBRE');
  nov.addRow(['MINISTERIO DE SALUD PÚBLICA']);
  nov.addRow(['KARDEX MENSUAL']);
  const headerRow = ['DESCRIPCION', 'FORMA FARMACEUTICA', 'CONCENTRACION', 'PRESENTACION'];
  headerRow[99] = 'SALDO FARMACIA';
  headerRow[100] = 'SALDO BODEGA';
  nov.addRow(headerRow);
  const dataRow = ['Paracetamol QA FIFO', 'Tableta', '500 mg', 'Caja x 100 tabletas'];
  dataRow[99] = 0;
  dataRow[100] = 10;
  nov.addRow(dataRow);
  const dupRow = ['Paracetamol QA FIFO', 'Tableta', '500 mg', 'Caja x 100 tabletas'];
  dupRow[99] = 0;
  dupRow[100] = 20;
  nov.addRow(dupRow);
  const buf = await wb.xlsx.writeBuffer();

  const wbRead = new ExcelJS.Workbook();
  await wbRead.xlsx.load(buf);
  const novSheet = wbRead.getWorksheet('NOVIEMBRE');
  const matrix = [];
  novSheet.eachRow((row) => {
    const arr = [];
    for (let c = 1; c <= 105; c += 1) {
      arr.push(row.getCell(c).value ?? '');
    }
    matrix.push(arr);
  });
  const parsed = extractSheetPreview(matrix);
  assert.equal(parsed.validRecords.length, 2);
  assert.equal(parsed.validRecords[1].descripcion, 'Paracetamol QA FIFO');
  assert.equal(parsed.validRecords[1].warehouseStock, 20);

  const importRes = await request('/medicines/import', jefeSession.token, {
    method: 'POST',
    body: JSON.stringify({ medicines: parsed.validRecords }),
  });
  assert.equal(importRes.status, 200, `Error importando Excel: ${importRes.text}`);
  assert.equal(importRes.json.imported, 1);

  const allMedsAdmin = (await request('/medicines', adminSession.token)).json;
  const qaMed = allMedsAdmin.find((m) => m.descripcion === 'Paracetamol QA FIFO');
  assert.ok(qaMed, 'El medicamento importado desde Excel debe existir en inventario');
  cleanupIds.medicineIds.push(qaMed.id);
  console.log('✓ Test 4: Carga masiva Excel multi-hoja estilo Kardex verificada');

  // ==================== TEST 5: INGRESO FIFO + VERIFICACIÓN FÍSICA + DESPACHO ====================
  const mov1 = await request('/movements', ventanillaSession.token, {
    method: 'POST',
    body: JSON.stringify({
      medicineId: qaMed.id,
      type: 'RECEIPT',
      quantity: 5,
      lotNumber: 'LOTE-FIFO-A',
      receivedAt: '2026-01-01T08:00:00.000Z',
      expiryDate: '2027-05-01T00:00:00.000Z',
      notes: 'Primer ingreso FIFO',
    }),
  });
  assert.equal(mov1.status, 201, `Error ingreso FIFO 1: ${mov1.text}`);

  const mov2 = await request('/movements', ventanillaSession.token, {
    method: 'POST',
    body: JSON.stringify({
      medicineId: qaMed.id,
      type: 'RECEIPT',
      quantity: 10,
      lotNumber: 'LOTE-FIFO-B',
      receivedAt: '2026-01-02T08:00:00.000Z',
      expiryDate: '2027-08-01T00:00:00.000Z',
      notes: 'Segundo ingreso FIFO',
    }),
  });
  assert.equal(mov2.status, 201, `Error ingreso FIFO 2: ${mov2.text}`);

  const rxFifoRes = await request('/prescriptions', medicoSession.token, {
    method: 'POST',
    body: JSON.stringify({
      prescribedAt: todayIso,
      service: 'Emergencia',
      recipeNo: 'REC-QA-FIFO',
      validityDays: 3,
      patientName: 'María López QA',
      documentId: '0912345678',
      medicalRecord: '0912345678',
      sex: 'F',
      diseaseState: 'Crónico',
      birthDate: '1985-01-10',
      age: '41 años 11 meses',
      cie10: 'J00X - Rinofaringitis aguda',
      hasAllergies: 'SI',
      allergies: 'Penicilina',
      warnings: 'Control en 48 horas.',
      shift: 'E',
      items: [{
        medicineId: qaMed.id,
        dose: '500 mg',
        frequencyHours: '8',
        durationDays: 3,
        route: 'Oral',
        quantity: 7,
        quantityWords: 'siete',
        schedule: 'Mañana, Medio día, Noche',
      }],
    }),
  });
  assert.equal(rxFifoRes.status, 201);
  cleanupIds.prescriptionIds.push(rxFifoRes.json.id);

  // Intentar despachar sin verificación física -> debe fallar con 400
  const prematureDispatch = await request(`/prescriptions/${rxFifoRes.json.id}/dispatch`, ventanillaSession.token, {
    method: 'POST',
  });
  assert.equal(prematureDispatch.status, 400, 'No debe permitir despachar sin verificación física');

  // Confirmar verificación física en Farmacia
  const itemId = rxFifoRes.json.items[0].id;
  const verifyRes = await request(`/prescriptions/${rxFifoRes.json.id}/verify`, ventanillaSession.token, {
    method: 'POST',
    body: JSON.stringify({
      notes: 'Verificado físicamente en percha',
      items: [{ itemId, physicalVerified: true, verifiedQuantity: 7 }],
    }),
  });
  assert.equal(verifyRes.status, 200, `Error en verificación física: ${verifyRes.text}`);
  assert.equal(verifyRes.json.status, 'VERIFIED');

  // Despachar tras verificar -> debe consumir 5 de LOTE-FIFO-A y 2 de LOTE-FIFO-B
  const dispatchRes = await request(`/prescriptions/${rxFifoRes.json.id}/dispatch`, ventanillaSession.token, {
    method: 'POST',
  });
  assert.equal(dispatchRes.status, 200, `Error en despacho FIFO: ${dispatchRes.text}`);
  assert.equal(dispatchRes.json.status, 'DISPATCHED');

  const batchesAfter = (await request(`/medicines/${qaMed.id}/batches`, ventanillaSession.token)).json.batches;
  const batchA = batchesAfter.find((b) => b.lotNumber === 'LOTE-FIFO-A');
  const batchB = batchesAfter.find((b) => b.lotNumber === 'LOTE-FIFO-B');
  assert.equal(batchA.remainingQuantity, 0, 'El primer lote FIFO debe quedar agotado (0)');
  assert.equal(batchB.remainingQuantity, 8, 'El segundo lote FIFO debe quedar con 8 unidades');
  console.log('✓ Test 5: Bloqueo sin verificación física, verificación en Ventanilla y descuento FIFO estricto verificados');

  // ==================== TEST 6: DASHBOARD SINCRONIZADO Y MÉTRICAS REALES ====================
  const dashRes = await request('/dashboard', ventanillaSession.token);
  assert.equal(dashRes.status, 200);
  assert.ok(Array.isArray(dashRes.json.activePrescriptions));
  assert.ok(dashRes.json.activePrescriptions.some((p) => p.recipeNo === 'Receta 1'), 'Receta 1 debe aparecer accesible en el Dashboard');
  assert.ok(dashRes.json.dispatchedTodayCount >= 1);
  assert.ok(dashRes.json.receiptsToday >= 15);
  assert.ok(dashRes.json.dispensedToday >= 7);
  assert.ok(dashRes.json.totalMedicines >= 12, 'totalMedicines debe reflejar el inventario real');
  assert.ok(typeof dashRes.json.totalPharmacyStock === 'number' && typeof dashRes.json.totalWarehouseStock === 'number');
  console.log(`✓ Test 6: Dashboard sincronizado (${dashRes.json.totalMedicines} medicamentos, ${dashRes.json.totalPharmacyStock} en farmacia) verificado`);

  // ==================== TEST 7: PDF OFICIAL DE RECETA Y ACTA DE CIERRE ====================
  const pdfRes = await fetch(`${BASE}/prescriptions/${rxFifoRes.json.id}/pdf`, {
    headers: { Authorization: `Bearer ${ventanillaSession.token}` },
  });
  assert.equal(pdfRes.status, 200);
  assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');
  const pdfBuffer = Buffer.from(await pdfRes.arrayBuffer());
  assert.ok(pdfBuffer.subarray(0, 5).toString('utf8') === '%PDF-', 'El archivo debe iniciar con firma %PDF-');
  assert.ok(pdfBuffer.length > 3000, `PDF demasiado pequeño (${pdfBuffer.length} bytes)`);

  const closureRes = await fetch(`${BASE}/closure/pdf`, {
    headers: { Authorization: `Bearer ${ventanillaSession.token}` },
  });
  assert.equal(closureRes.status, 200, 'Ventanilla debe poder generar el acta de cierre diario en PDF');
  assert.equal(closureRes.headers.get('content-type'), 'application/pdf');
  const closureBuffer = Buffer.from(await closureRes.arrayBuffer());
  assert.ok(closureBuffer.subarray(0, 5).toString('utf8') === '%PDF-', 'El acta de cierre debe ser un PDF válido');
  console.log(`✓ Test 7: PDF de receta (${pdfBuffer.length} B) y Acta de cierre diario profesional (${closureBuffer.length} B) verificados`);

  // ==================== TEST 8: CORRELATIVO AUTOMÁTICO SIN SERVICIO + IMPORT EXCEL POR VENTANILLA ====================
  const nextNoRes = await request('/prescriptions/next-number', medicoSession.token);
  assert.equal(nextNoRes.status, 200);
  assert.ok(/^\d{4,}$/.test(nextNoRes.json.nextRecipeNo), `Correlativo inválido: ${nextNoRes.json.nextRecipeNo}`);

  const autoRxRes = await request('/prescriptions', medicoSession.token, {
    method: 'POST',
    body: JSON.stringify({
      prescribedAt: todayIso,
      validityDays: 3,
      patientName: 'Paciente Correlativo QA',
      documentId: '1799887766',
      medicalRecord: '1799887766',
      sex: 'F',
      diseaseState: 'Agudo',
      birthDate: '1995-04-20',
      age: '31 años 7 meses',
      cie10: 'Z000 - Examen médico general',
      hasAllergies: 'NO',
      shift: 'NOCHE',
      items: [{
        medicineId: firstMed.id,
        dose: '1 tableta',
        frequencyHours: '12',
        durationDays: 2,
        route: 'Oral',
        quantity: 4,
        quantityWords: 'cuatro',
        schedule: 'Mañana, Noche',
      }],
    }),
  });
  assert.equal(autoRxRes.status, 201, `Error creando receta automática: ${autoRxRes.text}`);
  assert.equal(autoRxRes.json.recipeNo, nextNoRes.json.nextRecipeNo);
  assert.equal(autoRxRes.json.service, 'Turno Nocturno');
  cleanupIds.prescriptionIds.push(autoRxRes.json.id);

  const ventImportRes = await request('/medicines/import', ventanillaSession.token, {
    method: 'POST',
    body: JSON.stringify({ medicines: parsed.validRecords }),
  });
  assert.equal(ventImportRes.status, 200, `Ventanilla debe poder importar Excel: ${ventImportRes.text}`);
  console.log(`✓ Test 8: Correlativo automático (${autoRxRes.json.recipeNo}), servicio automático (${autoRxRes.json.service}) e importación Excel desde Ventanilla verificados`);

  console.log('\nTODAS LAS PRUEBAS E2E PASARON EXITOSAMENTE (8/8).');
} finally {
  // Limpieza de registros de prueba
  if (cleanupIds.prescriptionIds.length) {
    await prisma.movement.deleteMany({ where: { recipeNo: { in: ['Receta 1', 'REC-QA-FIFO'] } } });
    await prisma.prescription.deleteMany({ where: { id: { in: cleanupIds.prescriptionIds } } });
  }
  if (cleanupIds.medicineIds.length) {
    await prisma.movement.deleteMany({ where: { medicineId: { in: cleanupIds.medicineIds } } });
    await prisma.stockBatch.deleteMany({ where: { medicineId: { in: cleanupIds.medicineIds } } });
    await prisma.medicine.deleteMany({ where: { id: { in: cleanupIds.medicineIds } } });
  }
  if (cleanupIds.userIds.length) {
    await prisma.auditLog.deleteMany({ where: { userId: { in: cleanupIds.userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: cleanupIds.userIds } } });
  }
  if (cleanupIds.roleIds.length) {
    await prisma.role.deleteMany({ where: { id: { in: cleanupIds.roleIds } } });
  }
  await new Promise((resolve) => server.close(resolve));
  await prisma.$disconnect();
}
