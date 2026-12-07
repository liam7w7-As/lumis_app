import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const jsx = (type: unknown, props: unknown) => ({ type, props });
const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes)
  : node?.props ? [node, ...nodes(node.props.children)] : [];
function load(relative: string, modules: Record<string, unknown>) {
  const source = readFileSync(new URL(relative, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports: any = {};
  runInNewContext(outputText, { exports, require: (key: string) => {
    assert.ok(key in modules, 'Unexpected dependency: ' + key); return modules[key];
  } });
  return exports;
}
const react = {
  useCallback: (fn: unknown) => fn, useRef: (value: unknown) => ({ current: value }),
  useState: (value: unknown) => [value, () => {}], useEffect() {},
  useMemo: (fn: () => unknown) => fn(),
};
const native = {
  ActivityIndicator: 'ActivityIndicator', Pressable: 'Pressable', RefreshControl: 'RefreshControl', Text: 'Text', View: 'View',
  FlatList: 'FlatList', TextInput: 'TextInput', StyleSheet: { create: (style: unknown) => style }, Platform: { OS: 'android' },
};
const runtime = { react, 'react/jsx-runtime': { jsx, jsxs: jsx }, 'react-native': native };

function dashboard(novaled: boolean, status = 'online') {
  const paths: string[] = [], events: string[] = [];
  const exports = load('../../apps/mobile/src/screens/DashboardScreen.tsx', {
    ...runtime,
    '../tutorials/TutorialElements': { TutorialTarget: 'TutorialTarget', TutorialScrollView: 'TutorialScrollView', TutorialHelpButton: 'TutorialHelpButton',
      useTutorialAvailability() {}, withTutorial: (component: unknown) => component },
    '../components/LicenseStatusCard': { LicenseStatusCard: 'LicenseStatusCard' },
    '../tutorials/TutorialContext': { useTutorial: () => ({ notify: (event: string) => events.push(event) }) },
    '../lib/feedback': { feedback: { alert() {}, error() {} } },
    '@expo/vector-icons/Ionicons': { default: 'Icon', __esModule: true },
    'expo-router': { router: { push: (path: string) => paths.push(path) }, useFocusEffect() {} },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    '../context/BusinessContext': { useBusiness: () => ({ changeMode() {} }) },
    '../context/AuthContext': { useAuth: () => ({ user: { name: 'Owner' }, token: 'one-token' }) },
    '../context/LicenseContext': { useLicense: () => ({ refresh: async () => {} }) },
    '../theme/ThemeContext': { useTheme: () => ({ colors: {}, dark: false }) },
    '../components/ActionCard': { ActionCard: 'ActionCard' },
    '../components/SegmentedTabs': { SegmentedTabs: 'SegmentedTabs' },
    '../components/MiniBarChart': { MiniBarChart: 'MiniBarChart' },
    '../components/Logo': { Logo: 'Logo' },
    '../lib/api': { api: {}, ApiError: Error },
    '../lib/backend': { IS_NOVALED: novaled },
    '../receptionModule/ReceptionModuleProvider': { useReceptionModule: () => ({ status }) },
  });
  const tree = exports.DashboardScreen();
  const cards = nodes(tree).filter(node => node.type === 'ActionCard');
  return { tree, cards, paths, events };
}

test('Lumis abre sus cuatro módulos y Novaled conserva los dos accesos anteriores', () => {
  const lumis = dashboard(false);
  assert.deepEqual(lumis.cards.map(card => card.props.title), ['Cotizaciones', 'Ventas', 'Recepción', 'Mi catálogo']);
  for (const card of lumis.cards) card.props.onPress();
  assert.deepEqual(lumis.paths, ['/quotes', '/pos', '/recepcion', '/mi-catalogo']);
  assert.deepEqual(lumis.events, ['open-quotes']);
  const novaled = dashboard(true);
  assert.deepEqual(novaled.cards.map(card => card.props.title), ['Cotizaciones', 'Punto de venta']);
  for (const card of novaled.cards) card.props.onPress();
  assert.deepEqual(novaled.paths, ['/quotes', '/pos']);
});

test('el estado denegado indica el candado; la apertura inicial queda a cargo del guard del módulo', () => {
  for (const status of ['loading', 'denied', 'unavailable', 'offline']) {
    const app = dashboard(false, status);
    const reception = app.cards.find(card => card.props.title === 'Recepción');
    assert.ok(reception);
    assert.equal(nodes(reception).some(node => node.props.name === 'lock-closed-outline'), status === 'denied');
    reception.props.onPress();
    assert.deepEqual(app.paths, ['/recepcion']);
  }
});

function stack(permissions: { writeCatalog: boolean; viewCosts: boolean }) {
  const Stack = Object.assign(() => {}, { Screen: 'Screen', Protected: 'Protected' });
  const exports = load('../../apps/mobile/app/recepcion/_layout.tsx', {
    ...runtime, 'expo-router': { Stack },
    '../../src/components/AuthGuard': { RequireAuth: 'RequireAuth' },
    '../../src/hooks/useStackMotion': { useStackMotion: () => ({ headerShown: false }) },
    '../../src/receptionModule/IntegratedReceptionProvider': { IntegratedReceptionProvider: 'IntegratedReceptionProvider' },
    '../../src/receptionModule/ReceptionModuleProvider': { useReceptionModule: () => ({ session: { permissions } }) },
  });
  const tree = exports.default();
  assert.equal(tree.type, 'RequireAuth');
  assert.equal(tree.props.children.type, 'IntegratedReceptionProvider');
  return tree.props.children.props.children.type();
}

test('las rutas de edición requieren permiso de escritura y los PDF conservan consulta al vencer la licencia', () => {
  for (const permissions of [{ writeCatalog: false, viewCosts: true }, { writeCatalog: false, viewCosts: false }, { writeCatalog: true, viewCosts: true }]) {
    const tree = stack(permissions);
    const groups = nodes(tree).filter(node => node.type === 'Protected');
    const pdf = groups.find(group => nodes(group).some(node => node.props.name === 'catalogo-pdf'));
    const forms = groups.find(group => nodes(group).some(node => node.props.name === 'producto-formulario'));
    assert.equal(pdf?.props.guard, permissions.viewCosts);
    assert.equal(forms?.props.guard, permissions.writeCatalog);
    assert.ok(nodes(forms).some(node => node.props.name === 'producto-lote'));
    assert.ok(nodes(pdf).some(node => node.props.name === 'produccion'));
  }
});

test('el detalle de Recepción no ofrece cambios al usuario de consulta aunque conserve una sesión de Lumis', () => {
  const paths: unknown[] = [], operations: unknown[] = [];
  const product = { id: 'product-1', categoryId: 'category-1' };
  let permissions = { writeCatalog: false, markArt: false };
  const exports = load('../../apps/mobile/app/recepcion/producto/[id].tsx', {
    ...runtime,
    'expo-router': { router: { push: (path: unknown) => paths.push(path), canGoBack: () => false, replace: (path: unknown) => paths.push(path) }, useLocalSearchParams: () => ({ id: product.id }) },
    '../../../../recepcion/src/context/ReceptionCatalogProvider': { useReceptionCatalog: () => ({ catalog: { products: [product], categories: [], lots: [], suppliers: [] }, ready: true, pendingCount: 0, enqueue: (operation: unknown) => operations.push(operation), loadPhoto() {} }) },
    '../../../../recepcion/src/context/ReceptionSessionProvider': { useReceptionSession: () => ({ snapshot: { user: { role: 'admin' } }, online: true }) },
    '../../../../recepcion/src/lib/catalogId': { createCatalogId: () => 'operation-1' },
    '../../../../recepcion/src/ui/CatalogPhoto': { renderCatalogPhoto() {} },
    '../../../../recepcion/src/ui/CatalogProductState': { CatalogProductState: 'CatalogProductState' },
    '../../../../recepcion/src/ui/CatalogScreens': { CatalogDetailScreen: 'CatalogDetailScreen' },
    '../../../src/receptionModule/ReceptionModuleProvider': { useReceptionModule: () => ({ session: { permissions } }) },
  });
  const readonly = exports.default();
  assert.equal(readonly.props.onEdit, undefined); assert.equal(readonly.props.onAddLot, undefined); assert.equal(readonly.props.onSetArt, undefined);
  readonly.props.onBack(); assert.deepEqual(paths, ['/recepcion/catalogo']);
  permissions = { writeCatalog: true, markArt: true };
  const editable = exports.default();
  editable.props.onEdit(); editable.props.onAddLot(); editable.props.onSetArt(true);
  assert.equal((paths[1] as any).pathname, '/recepcion/producto-formulario');
  assert.equal((paths[2] as any).pathname, '/recepcion/producto-lote');
  assert.equal((operations[0] as any).kind, 'set-art');
});

test('el catálogo integrado exporta la marca de la empresa actual y conserva exportación de consulta', async () => {
  const effects: (() => unknown)[] = [], inputs: any[] = [], paths: string[] = [];
  const document = { uri: 'file://catalogo.pdf', name: 'catalogo.pdf', missingPhotos: 0 };
  const product = { id: 'product-1' };
  const exports = load('../../apps/mobile/app/recepcion/catalogo.tsx', {
    ...runtime, react: { ...react, useEffect: (effect: () => unknown) => effects.push(effect) },
    'expo-router': { router: { push: (path: string) => paths.push(path), canGoBack: () => false, replace: (path: string) => paths.push(path) } },
    '../../../recepcion/src/context/ReceptionCatalogProvider': { useReceptionCatalog: () => ({
      catalog: { products: [product] }, ready: true, pendingCount: 0, loadPhoto: async () => null,
      setPreview: (value: unknown) => assert.equal(value, document),
    }) },
    '../../../recepcion/src/context/ReceptionSessionProvider': { useReceptionSession: () => ({ snapshot: { user: { role: 'admin' } }, online: true }) },
    '../../../recepcion/src/lib/catalogPdfFile': { generateCatalogPdf: async (input: unknown) => { inputs.push(input); return document; },
      prepareCatalogPdfViewer: async () => {}, shareCatalogPdf: async () => true },
    '../../../recepcion/src/ui/CatalogPhoto': { renderCatalogPhoto() {} },
    '../../../recepcion/src/ui/CatalogScreens': { CatalogListScreen: 'CatalogListScreen' },
    '../../../recepcion/src/ui/ReceptionHost': { useReceptionHost: () => ({ colors: { accent: '#7a1020' }, logoUri: 'data:image/png;base64,current-company-logo' }) },
    '../../src/receptionModule/ReceptionModuleProvider': { useReceptionModule: () => ({ session: {
      permissions: { viewCosts: true, writeCatalog: false }, business: { nombre: 'Empresa actual', moneda: '$' },
    } }) },
  });
  const tree = exports.default(); effects.forEach(effect => effect());
  assert.equal(tree.props.onCreate, undefined);
  assert.equal(typeof tree.props.onExport, 'function');
  await tree.props.onExport([product], { withPhoto: true }, 'preview', 'Productos seleccionados');
  assert.equal(inputs[0].businessName, 'Empresa actual'); assert.equal(inputs[0].currency, '$');
  assert.equal(inputs[0].primaryColor, '#7a1020'); assert.equal(inputs[0].logoDataUri, 'data:image/png;base64,current-company-logo');
  assert.deepEqual(paths, ['/recepcion/catalogo-pdf']);
});
