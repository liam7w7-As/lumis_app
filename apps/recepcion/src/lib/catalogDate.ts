export function localCatalogDay(date = new Date()): string {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part, index) => String(part).padStart(index === 0 ? 4 : 2, '0')).join('-');
}

export const CATALOG_MIN_YEAR = 1000;
export const CATALOG_MAX_YEAR = 9999;

/** El mes usa el índice local de Date: enero es 0 y diciembre es 11. */
export interface CatalogDay {
  year: number;
  month: number;
  day: number;
}

export function catalogMonthLength(year: number, month: number): number {
  if (!Number.isInteger(year) || year < CATALOG_MIN_YEAR || year > CATALOG_MAX_YEAR ||
    !Number.isInteger(month) || month < 0 || month > 11) return 0;
  if (month === 1) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return [3, 5, 8, 10].includes(month) ? 30 : 31;
}

export function catalogDayIso({ year, month, day }: CatalogDay): string | null {
  const length = catalogMonthLength(year, month);
  if (!length || !Number.isInteger(day) || day < 1 || day > length) return null;
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Separa un día civil sin interpretarlo como un instante UTC. */
export function parseCatalogDay(value: string): CatalogDay | null {
  const match = /^([1-9]\d{3})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const parts = { year: Number(match[1]), month: Number(match[2]) - 1, day: Number(match[3]) };
  return catalogDayIso(parts) === value ? parts : null;
}

/** Puente para los borradores legados DD/MM/AAAA. Vacío significa sin filtro. */
export function catalogDayFromDisplay(value: string): string | null {
  if (!value.trim()) return '';
  const match = /^(\d{1,2})\/(\d{1,2})\/([1-9]\d{3})$/.exec(value.trim());
  if (!match) return null;
  return catalogDayIso({ year: Number(match[3]), month: Number(match[2]) - 1, day: Number(match[1]) });
}

export function catalogDayToDisplay(value: string): string {
  const parts = parseCatalogDay(value);
  return parts ? `${String(parts.day).padStart(2, '0')}/${String(parts.month + 1).padStart(2, '0')}/${parts.year}` : '';
}

/** Semanas completas, de lunes a domingo; null representa una celda vacía. */
export function catalogCalendarMonth(year: number, month: number): (string | null)[] {
  const length = catalogMonthLength(year, month);
  if (!length) return [];
  // El mediodía local evita cambios de fecha cerca de medianoche por horario de verano.
  const offset = (new Date(year, month, 1, 12).getDay() + 6) % 7;
  const cells = Math.ceil((offset + length) / 7) * 7;
  return Array.from({ length: cells }, (_, index) => {
    const day = index - offset + 1;
    return day < 1 || day > length ? null : catalogDayIso({ year, month, day });
  });
}

export function shiftCatalogMonth(year: number, month: number, offset: number): Pick<CatalogDay, 'year' | 'month'> | null {
  if (!catalogMonthLength(year, month) || !Number.isInteger(offset)) return null;
  const total = year * 12 + month + offset;
  const next = { year: Math.floor(total / 12), month: ((total % 12) + 12) % 12 };
  return catalogMonthLength(next.year, next.month) ? next : null;
}
