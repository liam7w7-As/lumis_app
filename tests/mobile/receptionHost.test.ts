import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import {
  defaultReceptionColors, receptionHostAllows, receptionHostAmount, receptionHostRoute, receptionHostStyles,
  type ReceptionHostColors, type ReceptionHostPermissions,
} from '../../apps/recepcion/src/ui/receptionHostModel';

test('las rutas integradas mantienen parámetros y no salen al inicio de la APK independiente', () => {
  assert.equal(receptionHostRoute('/recepcion/', '/inicio'), '/recepcion');
  assert.equal(receptionHostRoute('/recepcion', '/catalogo'), '/recepcion/catalogo');
  assert.equal(receptionHostRoute('/recepcion', '/recepcion/catalogo'), '/recepcion/catalogo');
  const original = { pathname: '/producto/[id]', params: { id: 'product-1', editable: false } };
  assert.deepEqual(receptionHostRoute('/recepcion', original), { ...original, pathname: '/recepcion/producto/[id]' });
  assert.equal(original.pathname, '/producto/[id]');
  assert.equal(receptionHostRoute('', '/inicio'), '/inicio');
  assert.equal(receptionHostRoute('', '/catalogo'), '/catalogo');
});

const dark: ReceptionHostColors = {
  ...defaultReceptionColors, background: '#10101a', surface: '#1c1c2b', text: '#f5f5ff', accent: '#fbcc00', onAccent: '#171700',
};
test('los importes usan la moneda del negocio y mantienen Bs. en Recepción independiente', () => {
  assert.equal(receptionHostAmount(1250.5, '$'), '$ 1.250,50');
  assert.equal(receptionHostAmount(0, 'USD'), 'USD 0,00');
  assert.equal(receptionHostAmount(20), 'Bs. 20,00');
});
test('el tema y el color de marca cambian las tarjetas y portales sin alterar otra empresa ni la paleta original', () => {
  const original = { card: { backgroundColor: defaultReceptionColors.surface, borderColor: defaultReceptionColors.border },
    title: { color: defaultReceptionColors.text }, primary: { backgroundColor: defaultReceptionColors.accent },
    primaryText: { color: defaultReceptionColors.surface }, nested: { transform: [{ scale: 1 }] } };
  const before = JSON.stringify(original);
  const first = receptionHostStyles(original, dark);
  const other = receptionHostStyles(original, { ...dark, accent: '#a133cc', onAccent: '#ffffff' });
  assert.equal(first.card.backgroundColor, dark.surface);
  assert.equal(first.title.color, dark.text);
  assert.equal(first.primary.backgroundColor, dark.accent);
  assert.equal(first.primaryText.color, dark.onAccent);
  assert.equal(other.primary.backgroundColor, '#a133cc');
  assert.equal(other.primaryText.color, '#ffffff');
  assert.equal(JSON.stringify(original), before);
  assert.deepEqual(first.nested.transform, [{ scale: 1 }]);
});

test('consulta y licencia vencida bloquean escritura y escaneo, conservando la gestión de accesos del administrador', () => {
  const viewer: ReceptionHostPermissions = { readCatalog: true, writeCatalog: false, viewCosts: false, markArt: false, manageAccess: false, scan: false };
  for (const action of ['writeCatalog', 'viewCosts', 'markArt', 'manageAccess', 'scan'] as const)
    assert.equal(receptionHostAllows(viewer, false, action), false);
  const admin = Object.fromEntries(Object.keys(viewer).map(key => [key, true])) as unknown as ReceptionHostPermissions;
  for (const action of ['writeCatalog', 'markArt', 'scan'] as const) assert.equal(receptionHostAllows(admin, true, action), false);
  for (const action of ['readCatalog', 'viewCosts', 'manageAccess'] as const) assert.equal(receptionHostAllows(admin, true, action), true);
  assert.equal(receptionHostAllows(undefined, false, 'markArt', true), true, 'La APK independiente conserva su permiso anterior.');
});

function presentation(palette: ReceptionHostColors, business: { name: string; logo?: string } = { name: 'Mi empresa' }) {
  const jsx = (type: unknown, props: any) => ({ type, props });
  const host = { colors: palette, integrated: true, businessName: business.name, logoUri: business.logo,
    allows: () => true };
  const modules: Record<string, unknown> = {
    'react/jsx-runtime': { jsx, jsxs: jsx },
    react: { useCallback: (value: unknown) => value, useEffect() {} },
    'react-native': { Image: 'Image', Text: 'Text', View: 'View', Animated: { View: 'AnimatedView' },
      StyleSheet: { create: (value: unknown) => value }, Platform: { OS: 'android' } },
    'react-native-safe-area-context': {}, '@expo/vector-icons/Ionicons': {},
    '../../../mobile/src/hooks/usePressMotion': { usePressMotion: () => ({ scale: 1 }) },
    '../../../mobile/src/context/MotionContext': { useReducedMotion: () => true },
    './designTokens': { colors: defaultReceptionColors, fonts: {}, layout: {}, shape: {} },
    './KeyboardFormScroll': {}, './ReceptionHost': {
      useReceptionHost: () => host,
      useReceptionStyles: (styles: object) => receptionHostStyles(styles, palette),
    },
  };
  const source = readFileSync(new URL('../../apps/recepcion/src/ui/LumisPresentation.tsx', import.meta.url), 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const exports: any = {};
  runInNewContext(output, { exports, require(key: string) { assert.ok(key in modules, key); return modules[key]; } });
  return exports;
}
function nodes(element: any): any[] {
  if (!element || typeof element !== 'object') return [];
  if (Array.isArray(element)) return element.flatMap(nodes);
  return [element, ...nodes(element.props?.children)];
}
test('el encabezado integrado usa el logo configurado sin una caja blanca y tiene respaldo por nombre', () => {
  const withLogo = nodes(presentation(dark, { name: 'Negocio A', logo: 'file:///brand.png' }).BrandMark({}));
  const image = withLogo.find(node => node.type === 'Image');
  assert.equal(image.props.source.uri, 'file:///brand.png');
  assert.equal(image.props.accessibilityLabel, 'Negocio A');
  assert.equal(image.props.style.backgroundColor, undefined);
  const fallback = nodes(presentation(dark, { name: 'Negocio B' }).BrandMark({}));
  assert.equal(fallback.some(node => node.type === 'Image'), false);
  assert.ok(fallback.some(node => node.props?.children === 'Negocio B'));
});

function screens(permissions: ReceptionHostPermissions, integrated = true) {
  const jsx = (type: unknown, props: any) => ({ type, props });
  const host = { colors: dark, integrated, businessName: 'Empresa del usuario',
    allows: (action: keyof ReceptionHostPermissions) => permissions[action] };
  const modules: Record<string, unknown> = {
    'react/jsx-runtime': { jsx, jsxs: jsx },
    react: { useState: (value: unknown) => [value, () => {}], useRef: (value: unknown) => ({ current: value }), useId: () => 'field' },
    'react-native': { Text: 'Text', View: 'View', Pressable: 'Pressable', ActivityIndicator: 'Loading',
      Animated: { View: 'AnimatedView' }, StyleSheet: { create: (value: unknown) => value } },
    'react-native-safe-area-context': {},
    '../context/ReceptionVoiceProvider': { useReceptionVoice: () => null },
    './VoiceControls': { ReadAloudButton: 'ReadAloudButton' },
    './designTokens': { colors: defaultReceptionColors, fonts: {}, layout: {}, shape: {} },
    './LumisPresentation': { Icon: 'Icon', BrandMark: 'BrandMark', IconButton: 'IconButton', usePressMotion: () => ({ scale: 1 }) },
    './KeyboardFormScroll': {}, './ReceptionHost': {
      useReceptionHost: () => host, useReceptionStyles: (styles: object) => receptionHostStyles(styles, dark),
    },
  };
  const source = readFileSync(new URL('../../apps/recepcion/src/ui/ReceptionScreens.tsx', import.meta.url), 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const exports: any = {};
  runInNewContext(output, { exports, require(key: string) { assert.ok(key in modules, key); return modules[key]; } });
  return exports;
}

const viewer: ReceptionHostPermissions = { readCatalog: true, writeCatalog: false, viewCosts: false, markArt: false, manageAccess: false, scan: false };
test('Recepción integrada se presenta como módulo sin saludo, empresa, usuarios ni otra sesión', () => {
  const ui = screens(viewer);
  const tree = nodes(ui.HomeScreen({
    user: { name: 'Vendedor', role: 'designer', businessName: 'Empresa antigua', textSize: 'normal' }, status: 'online',
    onRefresh() {}, onLogout() {}, onOpenSettings() {}, onOpenTeam() {}, onOpenCatalog() {},
    onCreateProduct() {}, onOpenProductionCost() {},
  }));
  const labels = tree.map(node => node.props?.label ?? node.props?.title).filter(Boolean);
  assert.ok(labels.includes('Recepción'));
  assert.ok(labels.includes('Productos'));
  assert.ok(!labels.includes('Cerrar sesión'));
  assert.ok(!labels.includes('Registrar producto'));
  assert.ok(!labels.includes('Costos de producción'));
  assert.ok(!labels.includes('Usuarios de la empresa'));
  assert.ok(!labels.includes('Volver a Lumis'));
  assert.ok(!labels.includes('Ajustes'));
  assert.ok(!tree.some(node => node.props?.children === 'Consulta'));
  assert.ok(!tree.some(node => node.type === 'BrandMark'));
  assert.ok(!tree.some(node => node.props?.children === 'Empresa del usuario'));
  assert.ok(!JSON.stringify(tree).includes('Hola,'));
  assert.ok(tree.some(node => node.props?.accessibilityLabel === 'Preferencias de Recepción'));
});

test('los botones primarios usan el contraste de marca y la APK independiente conserva Cerrar sesión', () => {
  const ui = screens(viewer);
  const tree = nodes(ui.Button({ label: 'Guardar', onPress() {} }));
  const text = tree.find(node => node.type === 'Text');
  assert.equal(text.props.style[1].color, dark.onAccent);
  const legacy = nodes(screens(viewer, false).HomeScreen({
    user: { name: 'Diseñador', role: 'designer', textSize: 'normal' }, status: 'online',
    onRefresh() {}, onLogout() {}, onOpenSettings() {}, onOpenCatalog() {},
  }));
  assert.ok(legacy.some(node => node.props?.label === 'Cerrar sesión'));
});
