import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { buildCatalogTechnicalSheet, catalogFileStem } from '../../apps/recepcion/src/lib/catalogTechnicalSheet';
import type { CatalogProduct } from '../../apps/recepcion/src/lib/catalogTypes';
import { DEFAULT_CATALOG_UNIT, productMeasurements } from '../../apps/recepcion/src/lib/catalogUnits';

const product: CatalogProduct = {
  id: 'plafon', name: 'Plafón LED', subtitle: 'Luz interior', description: 'Montaje al techo', categoryId: 'iluminacion',
  finishes: [{ name: 'Blanco', color: '#ffffff' }], tones: ['Neutra'],
  sizes: [{ diameterCm: 28, powerW: 36, measureMm: 280 }], artDone: false,
  salePrice: 149.99, photoVersion: 'foto',
};

test('la ficha de diseño exporta solo datos técnicos aunque el catálogo incluya precios', () => {
  const text = buildCatalogTechnicalSheet(product, 'Iluminación');
  assert.match(text, /Plafón LED\nLuz interior\nCategoría: Iluminación/);
  assert.match(text, /Blanco \(#ffffff\)/);
  assert.match(text, /Unidad: Unidad/);
  assert.match(text, /Medidas\n• Diámetro: 28 cm\n• Potencia: 36 W\n• Medida: 280 mm/);
  assert.match(text, /Tonos de luz: Neutra/);
  assert.doesNotMatch(text, /149\.99|precio|proveedor/i);
  assert.equal(catalogFileStem('../Plafón #12/36 W'), 'plafon-12-36-w');
  assert.equal(catalogFileStem('💡'), 'producto');
});

test('la ficha exportada combina medidas genéricas y anteriores, y conserva cero y decimales', () => {
  const text = buildCatalogTechnicalSheet({ ...product, unit: ' Caja ', measurements: [
    { name: 'Ancho', value: 0.125, unit: 'm' }, { name: 'Peso', value: 0, unit: 'Kg' },
  ] });
  assert.match(text, /Unidad: Caja/);
  assert.match(text, /Medidas\n• Ancho: 0\.125 m\n• Peso: 0 Kg\n• Diámetro: 28 cm\n• Potencia: 36 W\n• Medida: 280 mm/);
  assert.doesNotMatch(text, /Tamaños|149\.99|precio|proveedor/i);
  const empty = buildCatalogTechnicalSheet({ ...product, unit: '', measurements: [], sizes: [] });
  assert.match(empty, /Unidad: Unidad/);
  assert.doesNotMatch(empty, /Medidas/);
});

function visualSheet(product: CatalogProduct) {
  const jsx = (type: unknown, props: any) => typeof type === 'function' ? type(props) : { type, props };
  const modules: Record<string, unknown> = {
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { Text: 'Text', View: 'View', Platform: { OS: 'android' }, StyleSheet: { create: (value: unknown) => value } },
    'react-native-safe-area-context': {},
    '../lib/catalogUnits': { DEFAULT_CATALOG_UNIT, productMeasurements },
    '../lib/catalogFilters': {}, './ReceptionScreens': { colors: {} }, './VoiceControls': {},
    './designTokens': { fonts: {}, layout: {}, shape: {} }, './LumisPresentation': {}, './KeyboardFormScroll': {},
    './ReceptionHost': { useReceptionHost: () => ({ colors: {} }), useReceptionStyles: (styles: unknown) => styles },
  };
  const source = readFileSync(new URL('../../apps/recepcion/src/ui/catalogUi.tsx', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } });
  const exports: any = {};
  runInNewContext(outputText, { exports, require(key: string) { assert.ok(key in modules, key); return modules[key]; } });
  const text = (value: any): string => value == null || value === false ? ''
    : Array.isArray(value) ? value.map(text).join('') : typeof value === 'object' ? text(value.props?.children) : String(value);
  return text(exports.TechnicalSummary({ product, scale: 1 }));
}

test('la ficha visual muestra unidad y medidas combinadas sin revelar precios de diseño', () => {
  const text = visualSheet({ ...product, unit: 'Metro', measurements: [{ name: 'Largo', value: 2.5, unit: 'm' }] });
  assert.match(text, /Unidad: Metro/);
  assert.match(text, /MedidasLargo: 2,5 mDiámetro: 28 cmPotencia: 36 WMedida: 280 mm/);
  assert.doesNotMatch(text, /Tamaños|149[.,]99|precio|proveedor/i);
  const genericOnly = visualSheet({ ...product, unit: ' ', subtitle: '', description: '', finishes: [], tones: [], sizes: [],
    measurements: [{ name: 'Espesor', value: 0, unit: 'mm' }] });
  assert.match(genericOnly, /Unidad: Unidad/);
  assert.match(genericOnly, /Espesor: 0 mm/);
  assert.doesNotMatch(genericOnly, /Sin características registradas/);
});
