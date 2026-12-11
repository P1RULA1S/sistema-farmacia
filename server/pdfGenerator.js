import PDFDocument from 'pdfkit';

function formatDateDMY(value) {
  if (!value) return '____ / ____ / ______';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '____ / ____ / ______';
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function parseAgeParts(ageStr) {
  const text = String(ageStr || '');
  const yearsMatch = text.match(/(\d+)\s*a[nñ]o/i);
  const monthsMatch = text.match(/(\d+)\s*mes/i);
  if (yearsMatch || monthsMatch) {
    return {
      years: yearsMatch ? yearsMatch[1] : '0',
      months: monthsMatch ? monthsMatch[1] : '0',
    };
  }
  const numOnly = text.match(/^(\d+)$/);
  if (numOnly) return { years: numOnly[1], months: '0' };
  return { years: text || '__', months: '__' };
}

function parseFrequencyHours(freq) {
  const raw = String(freq || '').trim();
  const match = raw.match(/(\d+)/);
  return match ? match[1] : raw || '___';
}

function parseScheduleFlags(schedule) {
  const norm = String(schedule || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return {
    manana: norm.includes('manana') || norm.includes('desayuno') || norm.includes('am'),
    mediodia: norm.includes('medio dia') || norm.includes('mediodia') || norm.includes('almuerzo'),
    tarde: norm.includes('tarde') || norm.includes('vespert'),
    noche: norm.includes('noche') || norm.includes('merienda') || norm.includes('cena') || norm.includes('pm') || norm.includes('dormir'),
  };
}

function drawSunIcon(pdf, cx, cy, filled = false) {
  pdf.save();
  pdf.strokeColor('#222222').fillColor('#222222').lineWidth(0.7);
  if (filled) {
    pdf.circle(cx, cy, 4).fillAndStroke();
  } else {
    pdf.circle(cx, cy, 4).stroke();
  }
  for (let i = 0; i < 8; i += 1) {
    const angle = (Math.PI * 2 * i) / 8;
    const x1 = cx + Math.cos(angle) * 5.2;
    const y1 = cy + Math.sin(angle) * 5.2;
    const x2 = cx + Math.cos(angle) * 7.2;
    const y2 = cy + Math.sin(angle) * 7.2;
    pdf.moveTo(x1, y1).lineTo(x2, y2).stroke();
  }
  pdf.restore();
}

function drawAfternoonIcon(pdf, cx, cy) {
  pdf.save();
  pdf.strokeColor('#222222').lineWidth(0.7);
  pdf.moveTo(cx - 7, cy + 2).lineTo(cx + 7, cy + 2).stroke();
  pdf.arc(cx, cy + 2, 4.2, Math.PI, 0).stroke();
  for (const deg of [-145, -110, -70, -35]) {
    const rad = (deg * Math.PI) / 180;
    pdf.moveTo(cx + Math.cos(rad) * 5.4, cy + 2 + Math.sin(rad) * 5.4)
      .lineTo(cx + Math.cos(rad) * 7.3, cy + 2 + Math.sin(rad) * 7.3)
      .stroke();
  }
  pdf.restore();
}

function drawMoonIcon(pdf, cx, cy) {
  pdf.save();
  pdf.strokeColor('#222222').lineWidth(0.8);
  pdf.circle(cx, cy, 4.5).stroke();
  pdf.fillColor('#ffffff').circle(cx + 2.2, cy - 1.2, 3.6).fill();
  pdf.restore();
}

export function prescriptionPdf(prescription) {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({
      size: 'A4',
      margins: { top: 24, right: 28, bottom: 24, left: 28 },
      info: { Title: `Receta para Atención Ambulatoria ${prescription.recipeNo}` },
    });
    const chunks = [];
    pdf.on('data', (chunk) => chunks.push(chunk));
    pdf.on('error', reject);
    pdf.on('end', () => resolve(Buffer.concat(chunks)));

    const L = 28;
    const W = 539; // 595.28 - 56
    const border = '#222222';
    const shade = '#e6ebf0';
    const textDark = '#111111';
    const textMuted = '#444444';

    const box = (x, y, w, h, fillColor = null) => {
      pdf.save();
      if (fillColor) {
        pdf.rect(x, y, w, h).fillAndStroke(fillColor, border);
      } else {
        pdf.rect(x, y, w, h).strokeColor(border).lineWidth(0.75).stroke();
      }
      pdf.restore();
    };

    const drawCheckMark = (x, y, checked) => {
      pdf.save();
      pdf.lineWidth(0.7).strokeColor(border);
      pdf.moveTo(x, y + 7).lineTo(x + 14, y + 7).stroke();
      if (checked) {
        pdf.font('Helvetica-Bold').fontSize(8.5).fillColor(textDark).text('X', x + 3, y - 2, { width: 10, align: 'center', lineBreak: false });
      }
      pdf.restore();
    };

    // ENCABEZADO INSTITUCIONAL
    let y = 24;
    pdf.font('Helvetica-Bold').fontSize(9.5).fillColor(textDark)
      .text('LOGO INSTITUCIONAL', L, y, { width: W, align: 'center' });
    y += 12;
    pdf.font('Helvetica-Bold').fontSize(10.5).fillColor(textDark)
      .text(String(prescription.establishment || 'NOMBRE DEL ESTABLECIMIENTO DE SALUD').toUpperCase(), L, y, { width: W, align: 'center' });
    y += 13;
    pdf.font('Helvetica-Bold').fontSize(11).fillColor(textDark)
      .text('RECETA PARA ATENCIÓN AMBULATORIA', L, y, { width: W, align: 'center' });
    y += 18;

    // FILA SUPERIOR: Fecha, Servicio, Nro. Receta
    pdf.font('Helvetica-Bold').fontSize(8).fillColor(textDark)
      .text('Fecha de prescripción (DD/MM/AAAA): ', L, y, { continued: true })
      .font('Helvetica').text(formatDateDMY(prescription.prescribedAt));
    pdf.font('Helvetica-Bold').fontSize(8).fillColor(textDark)
      .text('Servicio: ', L + 225, y, { continued: true })
      .font('Helvetica').text(String(prescription.service || '—'));
    pdf.font('Helvetica-Bold').fontSize(8).fillColor(textDark)
      .text('Nro. Receta: ', L + 390, y, { continued: true })
      .font('Helvetica').text(String(prescription.recipeNo || '—'));
    y += 14;

    // SECCIÓN 1: DATOS DEL PACIENTE
    box(L, y, W, 16, shade);
    pdf.font('Helvetica-Bold').fontSize(8.5).fillColor(textDark).text('DATOS DEL PACIENTE', L + 5, y + 4);
    y += 16;

    // Fila 1: Apellidos y Nombres | Documento identidad | Sexo: F _ M _
    const r1H = 22;
    box(L, y, 250, r1H);
    box(L + 250, y, 175, r1H);
    box(L + 425, y, W - 425, r1H);
    pdf.font('Helvetica-Bold').fontSize(7.5).fillColor(textDark).text('Apellidos y Nombres:', L + 4, y + 3);
    pdf.font('Helvetica').fontSize(8.5).text(String(prescription.patientName || ''), L + 4, y + 11, { width: 242, lineBreak: false, ellipsis: true });
    pdf.font('Helvetica-Bold').fontSize(7.5).text('Documento identidad:', L + 254, y + 3);
    pdf.font('Helvetica').fontSize(8.5).text(String(prescription.documentId || ''), L + 254, y + 11, { width: 167, lineBreak: false });
    pdf.font('Helvetica-Bold').fontSize(7.5).text('Sexo:', L + 429, y + 7);
    pdf.font('Helvetica').fontSize(8).text('F', L + 455, y + 7);
    drawCheckMark(L + 464, y + 7, prescription.sex === 'F');
    pdf.font('Helvetica').fontSize(8).text('M', L + 485, y + 7);
    drawCheckMark(L + 496, y + 7, prescription.sex === 'M');
    y += r1H;

    // Fila 2: Historia clínica | Estado de la Enfermedad: Agudo _ Crónico _
    const r2H = 22;
    box(L, y, 250, r2H);
    box(L + 250, y, W - 250, r2H);
    pdf.font('Helvetica-Bold').fontSize(7.5).text('Historia clínica:', L + 4, y + 3);
    pdf.font('Helvetica').fontSize(8.5).text(String(prescription.medicalRecord || ''), L + 4, y + 11, { width: 242, lineBreak: false });
    pdf.font('Helvetica-Bold').fontSize(7.5).text('Estado de la Enfermedad:', L + 254, y + 7);
    pdf.font('Helvetica').fontSize(8).text('Agudo', L + 362, y + 7);
    drawCheckMark(L + 392, y + 7, prescription.diseaseState === 'Agudo');
    pdf.font('Helvetica').fontSize(8).text('Crónico', L + 420, y + 7);
    drawCheckMark(L + 454, y + 7, prescription.diseaseState === 'Crónico');
    y += r2H;

    // Fila 3: Fecha nacimiento | Edad: ___ años ___ meses | CIE:
    const r3H = 22;
    const ageParts = parseAgeParts(prescription.age);
    box(L, y, 250, r3H);
    box(L + 250, y, 175, r3H);
    box(L + 425, y, W - 425, r3H);
    pdf.font('Helvetica-Bold').fontSize(7.5).text('Fecha nacimiento:', L + 4, y + 3);
    pdf.font('Helvetica').fontSize(8.5).text(formatDateDMY(prescription.birthDate), L + 4, y + 11);
    pdf.font('Helvetica-Bold').fontSize(7.5).text('Edad:', L + 254, y + 7);
    pdf.font('Helvetica').fontSize(8.5).text(`${ageParts.years} años   ${ageParts.months} meses`, L + 282, y + 7, { width: 138 });
    pdf.font('Helvetica-Bold').fontSize(7.5).text('CIE:', L + 429, y + 3);
    pdf.font('Helvetica-Bold').fontSize(8.5).text(String(prescription.cie10 || ''), L + 429, y + 11, { width: 105, lineBreak: false, ellipsis: true });
    y += r3H;

    // Fila 4: Peso | Talla
    const r4H = 20;
    box(L, y, 250, r4H);
    box(L + 250, y, W - 250, r4H);
    pdf.font('Helvetica-Bold').fontSize(7.5).text('Peso: ', L + 4, y + 6, { continued: true })
      .font('Helvetica').text(`${prescription.weightKg != null ? prescription.weightKg : '_____'} kilogramos (si aplica)`);
    pdf.font('Helvetica-Bold').fontSize(7.5).text('Talla: ', L + 254, y + 6, { continued: true })
      .font('Helvetica').text(`${prescription.heightCm != null ? prescription.heightCm : '_____'} centímetros (si aplica)`);
    y += r4H;

    // Fila 5: Alergias: SI _ NO _ Especificar:
    const r5H = 20;
    box(L, y, W, r5H);
    pdf.font('Helvetica-Bold').fontSize(7.5).text('Alergias:', L + 4, y + 6);
    pdf.font('Helvetica').fontSize(8).text('SI', L + 48, y + 6);
    drawCheckMark(L + 60, y + 6, prescription.hasAllergies === 'SI');
    pdf.font('Helvetica').fontSize(8).text('NO', L + 86, y + 6);
    drawCheckMark(L + 102, y + 6, prescription.hasAllergies === 'NO');
    pdf.font('Helvetica-Bold').fontSize(7.5).text('Especificar: ', L + 132, y + 6, { continued: true })
      .font('Helvetica').text(prescription.hasAllergies === 'SI' ? String(prescription.allergies || '') : 'No refiere');
    y += r5H;

    // SECCIÓN 2: DATOS DEL MEDICAMENTO
    box(L, y, W, 16, shade);
    pdf.font('Helvetica-Bold').fontSize(8.5).fillColor(textDark).text('DATOS DEL MEDICAMENTO', L + 5, y + 4);
    y += 16;

    const medCols = [
      { label: 'Medicamento\n(DCI, forma farmacéutica y concentración)', w: 175 },
      { label: 'Dosis (unidad peso\ny/o volumen)', w: 72 },
      { label: 'Frecuencia', w: 68 },
      { label: 'Duración\nTratamiento', w: 56 },
      { label: 'Vía Adminis-\ntración', w: 66 },
      { label: 'Cantidad (nú-\nmero y letras)', w: W - 437 },
    ];
    const medHeadH = 26;
    let cx = L;
    for (const col of medCols) {
      box(cx, y, col.w, medHeadH, '#f5f7f9');
      pdf.font('Helvetica-Bold').fontSize(7).fillColor(textDark)
        .text(col.label, cx + 3, y + 4, { width: col.w - 6, align: 'center' });
      cx += col.w;
    }
    y += medHeadH;

    const items = Array.isArray(prescription.items) ? prescription.items : [];
    const medRowsCount = Math.max(3, Math.min(items.length, 6));
    const medRowH = items.length > 4 ? 22 : 25;
    for (let i = 0; i < medRowsCount; i += 1) {
      const item = items[i];
      cx = L;
      for (const col of medCols) {
        box(cx, y, col.w, medRowH);
        cx += col.w;
      }
      if (item) {
        const medTitle = `${item.medicine?.descripcion || ''} (${item.medicine?.formaFarmaceutica || ''} ${item.medicine?.concentracion || ''})`.trim();
        pdf.font('Helvetica').fontSize(7.5).fillColor(textDark)
          .text(medTitle, L + 4, y + 4, { width: medCols[0].w - 8, height: medRowH - 6, ellipsis: true });
        pdf.text(String(item.dose || ''), L + medCols[0].w + 4, y + 6, { width: medCols[1].w - 8, align: 'center' });
        pdf.text(`Cada ${parseFrequencyHours(item.frequencyHours)} horas`, L + medCols[0].w + medCols[1].w + 3, y + 6, { width: medCols[2].w - 6, align: 'center' });
        pdf.text(`${item.durationDays || '__'} días`, L + medCols[0].w + medCols[1].w + medCols[2].w + 3, y + 6, { width: medCols[3].w - 6, align: 'center' });
        pdf.text(String(item.route || ''), L + medCols[0].w + medCols[1].w + medCols[2].w + medCols[3].w + 3, y + 6, { width: medCols[4].w - 6, align: 'center' });
        pdf.text(`${item.quantity} (${item.quantityWords || ''})`, L + 437 + 3, y + 4, { width: medCols[5].w - 6, height: medRowH - 6, align: 'center' });
      } else {
        pdf.font('Helvetica').fontSize(7.5).fillColor(textMuted)
          .text('Cada ___ horas', L + medCols[0].w + medCols[1].w + 3, y + 7, { width: medCols[2].w - 6, align: 'center' });
        pdf.text('___ días', L + medCols[0].w + medCols[1].w + medCols[2].w + 3, y + 7, { width: medCols[3].w - 6, align: 'center' });
      }
      y += medRowH;
    }

    // SECCIÓN 3: DATOS DEL PRESCRIPTOR | VALIDADO / VERIFICADO
    const leftW = 320;
    const rightW = W - leftW;
    box(L, y, leftW, 24, shade);
    box(L + leftW, y, rightW, 24, shade);
    pdf.font('Helvetica-Bold').fontSize(8).fillColor(textDark).text('DATOS DEL PRESCRIPTOR:', L + 5, y + 8);
    const isVerified = prescription.status === 'VERIFIED' || prescription.status === 'DISPATCHED';
    pdf.font('Helvetica-Bold').fontSize(7.5).text(`VALIDADO   ${isVerified ? 'X' : '_____'}`, L + leftW + 8, y + 4);
    pdf.font('Helvetica-Bold').fontSize(7.5).text(`VERIFICADO ${isVerified ? 'X' : '_____'}`, L + leftW + 8, y + 14);
    y += 24;

    const sigH = 34;
    box(L, y, 200, 17);
    box(L, y + 17, 200, 17);
    box(L + 200, y, 120, sigH);
    box(L + leftW, y, rightW, 17);
    box(L + leftW, y + 17, rightW, 17);

    pdf.font('Helvetica-Bold').fontSize(7.5).fillColor(textDark).text('Apellido y nombre: ', L + 4, y + 5, { continued: true })
      .font('Helvetica').text(String(prescription.prescriberName || ''));
    pdf.font('Helvetica-Bold').fontSize(7.5).text('Nro. Reg. Prof.: ', L + 4, y + 22, { continued: true })
      .font('Helvetica').text(String(prescription.professionalRegistry || ''));
    pdf.font('Helvetica-Bold').fontSize(7.5).text('Firma:', L + 204, y + 4);

    pdf.font('Helvetica-Bold').fontSize(7.5).text('Apellido y nombre: ', L + leftW + 4, y + 5, { continued: true })
      .font('Helvetica').text(String(prescription.verifiedBy || ''));
    pdf.font('Helvetica-Bold').fontSize(7.5).text('Firma:', L + leftW + 4, y + 22);
    y += sigH;

    // BANDA VALIDEZ: 3 días
    box(L, y, W, 18);
    pdf.font('Helvetica-BoldOblique').fontSize(8.5).fillColor(textDark)
      .text(`VALIDEZ: ${prescription.validityDays || 3} días`, L, y + 5, { width: W, align: 'center' });
    y += 18;

    // SECCIÓN 4: INDICACIONES | Nro. Receta
    box(L, y, leftW, 16, shade);
    box(L + leftW, y, rightW, 16, shade);
    pdf.font('Helvetica-Bold').fontSize(8.5).fillColor(textDark).text('INDICACIONES', L + 5, y + 4);
    pdf.font('Helvetica-Bold').fontSize(8).text('Nro. Receta: ', L + leftW + 5, y + 4, { continued: true })
      .font('Helvetica').text(String(prescription.recipeNo || ''));
    y += 16;

    // Paciente y fecha de prescripción en INDICACIONES
    box(L, y, leftW, 18);
    box(L + leftW, y, rightW, 18);
    pdf.font('Helvetica-Bold').fontSize(7.5).text('Apellidos y Nombres: ', L + 4, y + 5, { continued: true })
      .font('Helvetica').text(String(prescription.patientName || ''));
    pdf.font('Helvetica-Bold').fontSize(7.5).text('Fecha de prescripción: ', L + leftW + 4, y + 5, { continued: true })
      .font('Helvetica').text(formatDateDMY(prescription.prescribedAt));
    y += 18;

    // Tabla de horarios (MAÑANA / MEDIO DÍA / TARDE / NOCHE)
    const indCols = [
      { label: 'Medicamento\n(DCI, concentración)', w: 128 },
      { label: 'Dosis', w: 56 },
      { label: 'Frecuencia', w: 62 },
      { label: 'Duración\nTratamiento', w: 52 },
      { label: 'Vía Adminis-\ntración', w: 57 },
      { label: 'MAÑANA', w: 46, icon: 'sun' },
      { label: 'MEDIO\nDÍA', w: 46, icon: 'noon' },
      { label: 'TARDE', w: 46, icon: 'afternoon' },
      { label: 'NOCHE', w: W - 493, icon: 'moon' },
    ];
    const indHeadH = 34;
    cx = L;
    for (const col of indCols) {
      box(cx, y, col.w, indHeadH, '#f5f7f9');
      if (col.icon) {
        const iconX = cx + col.w / 2;
        if (col.icon === 'sun') drawSunIcon(pdf, iconX, y + 10, false);
        if (col.icon === 'noon') drawSunIcon(pdf, iconX, y + 10, true);
        if (col.icon === 'afternoon') drawAfternoonIcon(pdf, iconX, y + 10);
        if (col.icon === 'moon') drawMoonIcon(pdf, iconX, y + 10);
        pdf.font('Helvetica-Bold').fontSize(6.3).fillColor(textDark)
          .text(col.label, cx + 2, y + 20, { width: col.w - 4, align: 'center' });
      } else {
        pdf.font('Helvetica-Bold').fontSize(7).fillColor(textDark)
          .text(col.label, cx + 3, y + 8, { width: col.w - 6, align: 'center' });
      }
      cx += col.w;
    }
    y += indHeadH;

    const indRowH = items.length > 4 ? 21 : 23;
    for (let i = 0; i < medRowsCount; i += 1) {
      const item = items[i];
      cx = L;
      for (const col of indCols) {
        box(cx, y, col.w, indRowH);
        cx += col.w;
      }
      if (item) {
        const flags = parseScheduleFlags(item.schedule);
        pdf.font('Helvetica').fontSize(7.2).fillColor(textDark)
          .text(`${item.medicine?.descripcion || ''} ${item.medicine?.concentracion || ''}`.trim(), L + 3, y + 4, { width: indCols[0].w - 6, height: indRowH - 6, ellipsis: true });
        pdf.text(String(item.dose || ''), L + indCols[0].w + 2, y + 6, { width: indCols[1].w - 4, align: 'center' });
        pdf.text(`Cada ${parseFrequencyHours(item.frequencyHours)} horas`, L + 184 + 2, y + 6, { width: indCols[2].w - 4, align: 'center' });
        pdf.text(`${item.durationDays || '__'} días`, L + 246 + 2, y + 6, { width: indCols[3].w - 4, align: 'center' });
        pdf.text(String(item.route || ''), L + 298 + 2, y + 6, { width: indCols[4].w - 4, align: 'center' });
        pdf.font('Helvetica-Bold').fontSize(9);
        if (flags.manana) pdf.text('X', L + 355, y + 6, { width: indCols[5].w, align: 'center' });
        if (flags.mediodia) pdf.text('X', L + 401, y + 6, { width: indCols[6].w, align: 'center' });
        if (flags.tarde) pdf.text('X', L + 447, y + 6, { width: indCols[7].w, align: 'center' });
        if (flags.noche) pdf.text('X', L + 493, y + 6, { width: indCols[8].w, align: 'center' });
      } else {
        pdf.font('Helvetica').fontSize(7.2).fillColor(textMuted)
          .text('Cada ___ horas', L + 184 + 2, y + 6, { width: indCols[2].w - 4, align: 'center' });
        pdf.text('___ días', L + 246 + 2, y + 6, { width: indCols[3].w - 4, align: 'center' });
      }
      y += indRowH;
    }

    // PIE DE INDICACIONES: DATOS DEL PRESCRIPTOR | ADVERTENCIAS Y RECOMENDACIONES
    const footLeftW = 240;
    const footRightW = W - footLeftW;
    box(L, y, footLeftW, 16, shade);
    box(L + footLeftW, y, footRightW, 16, shade);
    pdf.font('Helvetica-Bold').fontSize(7.5).fillColor(textDark).text('DATOS DEL PRESCRIPTOR', L + 5, y + 4);
    pdf.font('Helvetica-Bold').fontSize(7.5).text('ADVERTENCIAS Y RECOMENDACIONES:', L + footLeftW + 5, y + 4);
    y += 16;

    const footH = 54;
    box(L, y, footLeftW, 18);
    box(L, y + 18, footLeftW, 18);
    box(L, y + 36, footLeftW, 18);
    box(L + footLeftW, y, footRightW, footH);

    pdf.font('Helvetica-Bold').fontSize(7.5).text('Apellido y nombre: ', L + 4, y + 5, { continued: true })
      .font('Helvetica').text(String(prescription.prescriberName || ''));
    pdf.font('Helvetica-Bold').fontSize(7.5).text('Nro. Registro Profesional: ', L + 4, y + 23, { continued: true })
      .font('Helvetica').text(String(prescription.professionalRegistry || ''));
    pdf.font('Helvetica-Bold').fontSize(7.5).text('Firma:', L + 4, y + 41);

    pdf.font('Helvetica').fontSize(8).fillColor(textDark)
      .text(String(prescription.warnings || 'Seguir estrictamente las indicaciones y horarios prescritos. No automedicarse.'), L + footLeftW + 6, y + 6, {
        width: footRightW - 12,
        height: footH - 12,
      });

    pdf.end();
  });
}

function movementTypeLabel(type) {
  if (type === 'RECEIPT') return 'Ingreso directo';
  if (type === 'WAREHOUSE_TO_PHARMACY') return 'Traslado Bodega';
  if (type === 'DISPENSING') return 'Despacho receta';
  return type || 'Movimiento';
}

export function dailyClosurePdf({ establishment, dateLabel, generatedBy, summary, movements }) {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({
      size: 'A4',
      margins: { top: 32, right: 32, bottom: 36, left: 32 },
      info: { Title: `Acta de Cierre Diario de Farmacia - ${dateLabel}` },
    });
    const chunks = [];
    pdf.on('data', (chunk) => chunks.push(chunk));
    pdf.on('error', reject);
    pdf.on('end', () => resolve(Buffer.concat(chunks)));

    const L = 32;
    const W = 531; // 595.28 - 64
    const blue = '#0f4c81';
    const border = '#cbd5e1';
    const shade = '#f1f5f9';
    const textDark = '#0f172a';
    const textMuted = '#475569';

    const drawHeader = () => {
      pdf.rect(L, 32, W, 56).fill(blue);
      pdf.font('Helvetica-Bold').fontSize(9).fillColor('#dbeafe')
        .text('MINISTERIO DE SALUD PÚBLICA', L + 14, 42, { width: W - 28 });
      pdf.font('Helvetica-Bold').fontSize(12).fillColor('#ffffff')
        .text(String(establishment || 'ESTABLECIMIENTO DE SALUD').toUpperCase(), L + 14, 54, { width: W - 28 });
      pdf.font('Helvetica-Bold').fontSize(10).fillColor('#e0f2fe')
        .text('ACTA DE CIERRE DIARIO DE FARMACIA', L + 14, 70, { width: W - 28 });
    };

    const drawTableHeader = (topY) => {
      const cols = [
        { label: 'Hora', w: 42 },
        { label: 'Tipo', w: 72 },
        { label: 'Medicamento', w: 145 },
        { label: 'Lote', w: 58 },
        { label: 'Turno / Origen', w: 62 },
        { label: 'Receta', w: 56 },
        { label: 'Cant.', w: 34 },
        { label: 'Responsable', w: W - 469 },
      ];
      let cx = L;
      pdf.rect(L, topY, W, 20).fillAndStroke('#e2e8f0', border);
      for (const col of cols) {
        pdf.font('Helvetica-Bold').fontSize(7.2).fillColor(textDark)
          .text(col.label, cx + 3, topY + 6, { width: col.w - 6, align: col.label === 'Cant.' ? 'right' : 'left', lineBreak: false });
        cx += col.w;
      }
      return { cols, nextY: topY + 20 };
    };

    drawHeader();
    let y = 98;

    // Bloque de metadatos
    pdf.rect(L, y, W, 42).fillAndStroke('#f8fafc', border);
    const nowTime = new Date().toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' });
    pdf.font('Helvetica-Bold').fontSize(8).fillColor(textMuted).text('Fecha de cierre:', L + 10, y + 8);
    pdf.font('Helvetica').fontSize(8.5).fillColor(textDark).text(String(dateLabel || ''), L + 85, y + 8);
    pdf.font('Helvetica-Bold').fontSize(8).fillColor(textMuted).text('Hora de emisión:', L + 280, y + 8);
    pdf.font('Helvetica').fontSize(8.5).fillColor(textDark).text(nowTime, L + 358, y + 8);

    pdf.font('Helvetica-Bold').fontSize(8).fillColor(textMuted).text('Responsable:', L + 10, y + 24);
    pdf.font('Helvetica').fontSize(8.5).fillColor(textDark).text(String(generatedBy || 'Personal de Farmacia'), L + 85, y + 24, { width: 185, lineBreak: false, ellipsis: true });
    pdf.font('Helvetica-Bold').fontSize(8).fillColor(textMuted).text('Movimientos:', L + 280, y + 24);
    pdf.font('Helvetica').fontSize(8.5).fillColor(textDark).text(`${movements.length} registros en el día`, L + 358, y + 24);
    y += 52;

    // Resumen en 5 cajas
    const cards = [
      { label: 'Consulta Ext. (CE)', value: summary.ce || 0 },
      { label: 'Emergencia (E)', value: summary.e || 0 },
      { label: 'Turno Nocturno', value: summary.noche || 0 },
      { label: 'Ingresos del día', value: summary.ingresos || 0 },
      { label: 'Total Despachado', value: summary.totalDespachado || 0, highlight: true },
    ];
    const gap = 6;
    const cardW = (W - gap * 4) / 5;
    cards.forEach((card, idx) => {
      const cx = L + idx * (cardW + gap);
      pdf.rect(cx, y, cardW, 44).fillAndStroke(card.highlight ? '#eaf3fb' : '#ffffff', card.highlight ? blue : border);
      pdf.font('Helvetica-Bold').fontSize(7).fillColor(card.highlight ? blue : textMuted)
        .text(card.label, cx + 6, y + 8, { width: cardW - 12, lineBreak: false });
      pdf.font('Helvetica-Bold').fontSize(14).fillColor(card.highlight ? blue : textDark)
        .text(String(card.value), cx + 6, y + 21, { width: cardW - 12, lineBreak: false });
    });
    y += 56;

    // Título de tabla
    pdf.font('Helvetica-Bold').fontSize(9).fillColor(textDark)
      .text('DETALLE CRONOLÓGICO DE MOVIMIENTOS (ORDEN DE LLEGADA)', L, y);
    y += 14;

    let tableState = drawTableHeader(y);
    y = tableState.nextY;

    if (!movements.length) {
      pdf.rect(L, y, W, 32).strokeColor(border).stroke();
      pdf.font('Helvetica').fontSize(8.5).fillColor(textMuted)
        .text('No se registraron movimientos en esta jornada.', L, y + 11, { width: W, align: 'center' });
      y += 42;
    } else {
      for (let i = 0; i < movements.length; i += 1) {
        const mov = movements[i];
        if (y > 700) {
          pdf.addPage();
          y = 36;
          tableState = drawTableHeader(y);
          y = tableState.nextY;
        }
        const rowH = 20;
        if (i % 2 === 1) {
          pdf.rect(L, y, W, rowH).fillAndStroke('#f8fafc', border);
        } else {
          pdf.rect(L, y, W, rowH).strokeColor(border).stroke();
        }
        const hora = mov.createdAt
          ? new Date(mov.createdAt).toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' })
          : '—';
        const medName = mov.medicine
          ? `${mov.medicine.descripcion}${mov.medicine.concentracion ? ` (${mov.medicine.concentracion})` : ''}`
          : 'Medicamento';
        const values = [
          hora,
          movementTypeLabel(mov.type),
          medName,
          mov.lotNumber || '—',
          mov.shift || (mov.type === 'DISPENSING' ? '—' : 'Farmacia'),
          mov.recipeNo || (mov.notes ? mov.notes.slice(0, 14) : '—'),
          String(mov.quantity ?? 0),
          mov.user?.name || '—',
        ];
        let cx = L;
        tableState.cols.forEach((col, colIdx) => {
          pdf.font(colIdx === 6 ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.3).fillColor(textDark)
            .text(values[colIdx], cx + 3, y + 6, {
              width: col.w - 6,
              align: colIdx === 6 ? 'right' : 'left',
              lineBreak: false,
              ellipsis: true,
            });
          cx += col.w;
        });
        y += rowH;
      }
      y += 14;
    }

    if (y > 685) {
      pdf.addPage();
      y = 40;
    }

    // Observaciones y firmas formales
    pdf.rect(L, y, W, 38).fillAndStroke(shade, border);
    pdf.font('Helvetica-Bold').fontSize(7.5).fillColor(textMuted).text('OBSERVACIONES DEL CIERRE:', L + 8, y + 7);
    pdf.font('Helvetica').fontSize(8).fillColor(textDark)
      .text('Los ingresos y egresos detallados en la presente acta corresponden a los movimientos registrados en orden cronológico de llegada y despacho.', L + 8, y + 20, { width: W - 16 });
    y += 58;

    const sigW = (W - 40) / 2;
    pdf.moveTo(L + 10, y + 26).lineTo(L + sigW, y + 26).strokeColor('#475569').lineWidth(0.8).stroke();
    pdf.font('Helvetica-Bold').fontSize(8).fillColor(textDark)
      .text('Responsable de Ventanilla / Farmacia', L + 10, y + 32, { width: sigW - 10, align: 'center' });
    pdf.font('Helvetica').fontSize(7.5).fillColor(textMuted)
      .text(String(generatedBy || ''), L + 10, y + 44, { width: sigW - 10, align: 'center' });

    const sig2X = L + sigW + 40;
    pdf.moveTo(sig2X, y + 26).lineTo(sig2X + sigW - 10, y + 26).strokeColor('#475569').lineWidth(0.8).stroke();
    pdf.font('Helvetica-Bold').fontSize(8).fillColor(textDark)
      .text('Jefe de Farmacia / Dirección del Establecimiento', sig2X, y + 32, { width: sigW - 10, align: 'center' });
    pdf.font('Helvetica').fontSize(7.5).fillColor(textMuted)
      .text('Firma y sello de conformidad', sig2X, y + 44, { width: sigW - 10, align: 'center' });

    // Pie de página
    pdf.font('Helvetica').fontSize(7.5).fillColor(textMuted)
      .text(`${establishment || 'Establecimiento de Salud'} · Documento oficial de control interno de farmacia`, L, 790, { width: W, align: 'center' });

    pdf.end();
  });
}
