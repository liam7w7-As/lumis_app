const units: Record<string, number> = {
  cero: 0, un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8,
  nueve: 9, diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16,
  diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20, veintiuno: 21, veintiun: 21,
  veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25, veintiseis: 26,
  veintisiete: 27, veintiocho: 28, veintinueve: 29, treinta: 30, cuarenta: 40, cincuenta: 50,
  sesenta: 60, setenta: 70, ochenta: 80, noventa: 90, cien: 100, ciento: 100, doscientos: 200,
  trescientos: 300, cuatrocientos: 400, quinientos: 500, seiscientos: 600, setecientos: 700,
  ochocientos: 800, novecientos: 900,
};

const plain = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

function spokenInteger(text: string): string | null {
  if (/^\d+$/.test(text)) return text;
  const words = text.split(/\s+/).filter(word => word !== 'y');
  if (!words.length || words.some(word => !(word in units) && word !== 'mil' && word !== 'millon' && word !== 'millones')) return null;
  if (words.length > 1 && words.every(word => units[word] < 10)) return words.map(word => units[word]).join('');
  const group = (items: string[]): number | null => {
    if (!items.length) return 0;
    let hundreds = 0;
    if (units[items[0]] >= 100) { hundreds = units[items[0]]; items = items.slice(1); }
    if (!items.length) return hundreds;
    const tens = units[items[0]], digit = units[items[1]];
    if (items.length === 1 && tens < 100) return hundreds + tens;
    if (items.length === 2 && tens >= 30 && tens <= 90 && tens % 10 === 0 && digit > 0 && digit < 10) return hundreds + tens + digit;
    return null;
  };
  const thousands = (items: string[]): number | null => {
    const at = items.indexOf('mil');
    if (at === -1) return group(items);
    const before = at ? group(items.slice(0, at)) : 1;
    const after = group(items.slice(at + 1));
    return before === null || after === null ? null : before * 1000 + after;
  };
  const at = words.findIndex(word => word === 'millon' || word === 'millones');
  if (at !== -1) {
    const before = group(words.slice(0, at));
    const after = thousands(words.slice(at + 1));
    return !before || after === null ? null : String(before * 1000000 + after);
  }
  const result = thousands(words);
  return result === null ? null : String(result);
}

export function spokenNumber(text: string): string | null {
  const cleaned = plain(text).replace(/\b(?:bolivianos?|pesos?|bs)\b\.?/g, '').replace(/\s+centavos?$/, '').trim();
  if (/^\d{1,3}(?:[. ]\d{3})+,\d+$/.test(cleaned)) return cleaned.replace(/[. ]/g, '').replace(',', '.');
  if (/^\d+(?:[.,]\d+)?$/.test(cleaned)) return cleaned.replace(',', '.');
  const parts = cleaned.split(/\s+(?:coma|punto|con)\s+/);
  if (parts.length > 2) return null;
  const whole = spokenInteger(parts[0]);
  if (whole === null) return null;
  if (parts.length === 1) return whole;
  const fraction = spokenInteger(parts[1]);
  return fraction === null ? null : whole + '.' + fraction;
}

export function chooseSpanishLocale(locales: readonly string[], fallback = 'es-BO'): string {
  for (const preferred of ['es-BO', 'es-MX', 'es-ES', 'es-AR', 'es-US', 'es']) {
    const match = locales.find(locale => locale.replace('_', '-').toLowerCase() === preferred.toLowerCase());
    if (match) return match;
  }
  return locales.find(locale => /^es(?:[-_]|$)/i.test(locale)) ?? fallback;
}

export function speechChunks(text: string, maxLength = 3000): string[] {
  const pieces: string[] = [];
  let remaining = text.trim();
  while (remaining.length > maxLength) {
    const boundary = remaining.lastIndexOf(' ', maxLength);
    const end = boundary > 0 ? boundary : maxLength;
    pieces.push(remaining.slice(0, end));
    remaining = remaining.slice(end).trimStart();
  }
  if (remaining) pieces.push(remaining);
  return pieces;
}
