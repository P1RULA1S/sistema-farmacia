export function calculateAgeYearsMonths(birthDateStr, referenceDate = new Date()) {
  if (!birthDateStr) return null;
  const birth = new Date(`${birthDateStr}T00:00:00`);
  if (Number.isNaN(birth.getTime())) return null;
  const ref = new Date(referenceDate);
  ref.setHours(0, 0, 0, 0);
  if (birth > ref) return { years: 0, months: 0, label: '0 años 0 meses' };

  let years = ref.getFullYear() - birth.getFullYear();
  let months = ref.getMonth() - birth.getMonth();
  if (ref.getDate() < birth.getDate()) {
    months -= 1;
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }
  years = Math.max(0, years);
  months = Math.max(0, months);
  return {
    years,
    months,
    label: `${years} ${years === 1 ? 'año' : 'años'} ${months} ${months === 1 ? 'mes' : 'meses'}`,
  };
}

const UNITS = ['', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve'];
const TEENS = ['diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve'];
const TENS = ['', '', 'veinte', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'];
const HUNDREDS = ['', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos'];

function underThousand(n) {
  if (n === 0) return '';
  if (n === 100) return 'cien';
  const h = Math.floor(n / 100);
  const rem = n % 100;
  let out = h ? `${HUNDREDS[h]} ` : '';
  if (rem < 10) out += UNITS[rem];
  else if (rem < 20) out += TEENS[rem - 10];
  else if (rem < 30) out += rem === 20 ? 'veinte' : `veinti${UNITS[rem - 20]}`;
  else {
    const t = Math.floor(rem / 10);
    const u = rem % 10;
    out += u ? `${TENS[t]} y ${UNITS[u]}` : TENS[t];
  }
  return out.trim();
}

export function numberToSpanishWords(value) {
  const num = Math.floor(Number(value));
  if (!Number.isFinite(num) || num <= 0) return '';
  if (num > 999999) return String(num);
  if (num < 1000) return underThousand(num);
  const thousands = Math.floor(num / 1000);
  const rest = num % 1000;
  const thText = thousands === 1 ? 'mil' : `${underThousand(thousands)} mil`;
  return rest ? `${thText} ${underThousand(rest)}`.trim() : thText;
}
