import assert from 'node:assert/strict';
import test from 'node:test';
import {
  catalogCalendarMonth, catalogDayFromDisplay, catalogDayIso, catalogDayToDisplay,
  catalogMonthLength, localCatalogDay, parseCatalogDay, shiftCatalogMonth,
} from '../../apps/recepcion/src/lib/catalogDate';
import { filterDraft, parseCatalogFilters } from '../../apps/recepcion/src/lib/catalogFilters';

test('el selector conserva los borradores legados, las fechas ISO y los filtros vacíos', () => {
  assert.equal(catalogDayFromDisplay(' 29/2/2028 '), '2028-02-29');
  assert.equal(catalogDayToDisplay('2028-02-29'), '29/02/2028');
  assert.equal(catalogDayFromDisplay(''), '');
  assert.equal(catalogDayFromDisplay('  '), '');
  assert.equal(catalogDayToDisplay(''), '');
  const original = { from: '2028-02-29', to: '2028-03-01' };
  const draft = filterDraft(original);
  const fromPicker = catalogDayFromDisplay(draft.from);
  assert.equal(fromPicker, original.from);
  const result = parseCatalogFilters({ ...draft, from: catalogDayToDisplay(fromPicker!) }, true);
  assert.ok('filters' in result);
  assert.equal(result.filters.from, original.from);
  assert.equal(result.filters.to, original.to);
  const cleared = parseCatalogFilters({ ...draft, from: catalogDayToDisplay('') }, true);
  assert.ok('filters' in cleared);
  assert.equal(cleared.filters.from, undefined);
  assert.equal(cleared.filters.to, original.to);
});

test('las fechas rechazan días inexistentes, formatos ambiguos y años fuera del contrato', () => {
  assert.equal(catalogMonthLength(2000, 1), 29);
  assert.equal(catalogMonthLength(1900, 1), 28);
  assert.equal(catalogMonthLength(2100, 1), 28);
  assert.deepEqual(parseCatalogDay('2028-02-29'), { year: 2028, month: 1, day: 29 });
  for (const invalid of ['2027-02-29', '2026-04-31', '2026-00-10', '2026-13-10', '2026-01-00', '2026-1-01', '0999-01-01', '10000-01-01', '2026-12-04T00:00:00Z']) {
    assert.equal(parseCatalogDay(invalid), null, invalid);
  }
  for (const invalid of ['29/02/2027', '31/04/2026', '04/12/26', '2026-12-04', '1/1/0999']) {
    assert.equal(catalogDayFromDisplay(invalid), null, invalid);
  }
  assert.equal(catalogDayIso({ year: 2026, month: 1, day: 1.5 }), null);
  assert.equal(catalogDayIso({ year: NaN, month: 0, day: 1 }), null);
  assert.equal(catalogMonthLength(2026, -1), 0);
});

test('las semanas empiezan en lunes y contienen cada día una sola vez, incluidos meses de seis semanas', () => {
  const february = catalogCalendarMonth(2026, 1);
  assert.equal(february.length, 35);
  assert.deepEqual(february.slice(0, 6), Array(6).fill(null));
  assert.equal(february[6], '2026-02-01');
  assert.equal(february[33], '2026-02-28');
  assert.equal(february[34], null);
  const march = catalogCalendarMonth(2026, 2);
  assert.equal(march.length, 42);
  const dates = march.filter((value): value is string => value !== null);
  assert.equal(new Set(dates).size, 31);
  assert.deepEqual(dates, Array.from({ length: 31 }, (_, index) => `2026-03-${String(index + 1).padStart(2, '0')}`));
  assert.deepEqual(catalogCalendarMonth(2026, 12), []);
});

test('navegar entre meses y años respeta sus límites y no arrastra un día 31 al mes siguiente', () => {
  assert.deepEqual(shiftCatalogMonth(2026, 11, 1), { year: 2027, month: 0 });
  assert.deepEqual(shiftCatalogMonth(2026, 0, -1), { year: 2025, month: 11 });
  assert.deepEqual(shiftCatalogMonth(2026, 0, 13), { year: 2027, month: 1 });
  assert.equal(shiftCatalogMonth(1000, 0, -1), null);
  assert.equal(shiftCatalogMonth(9999, 11, 1), null);
  assert.equal(shiftCatalogMonth(2026, 0, .5), null);
});

test('el día local y el calendario no cambian por usar zonas horarias positivas o negativas', () => {
  const previous = process.env.TZ;
  try {
    for (const zone of ['America/La_Paz', 'Pacific/Auckland', 'America/New_York', 'Pacific/Honolulu']) {
      process.env.TZ = zone;
      assert.equal(localCatalogDay(new Date(2026, 11, 4, 0, 15)), '2026-12-04', zone);
      assert.equal(localCatalogDay(new Date(2026, 11, 4, 23, 45)), '2026-12-04', zone);
      assert.equal(catalogDayToDisplay('2026-12-04'), '04/12/2026', zone);
      assert.equal(catalogCalendarMonth(2026, 11)[4], '2026-12-04', zone);
      assert.equal(catalogDayFromDisplay('08/03/2026'), '2026-03-08', zone);
    }
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});
