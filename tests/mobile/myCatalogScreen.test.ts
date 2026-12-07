import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

function catalog() {
  const state: unknown[] = []; let cursor = 0, tree: any;
  let token: string | null = 'owner-one';
  let fetchCatalog: (page: number) => Promise<any> = async () => {};
  let hasMore = false, loadingMore = false;
  const effects: (() => void)[] = [];
  const calls: { token: string; page?: number }[] = [], routes: string[] = [], reloads: boolean[] = [], more: boolean[] = [];
  const products = [
    { id: 1, name: 'Café molido', unit: 'kg', marca: 'Andes', procedencia: 'Bolivia', codigoInterno: 'A-123', price: 0 },
    { id: 2, name: 'Leche', unit: 'Litro', marca: 'Otra marca', procedencia: null, codigoInterno: null, price: 15 },
  ];
  const jsx = (type: unknown, props: unknown) => ({ type, props });
  const modules: Record<string, unknown> = {
    react: {
      useState(initial: unknown) { const index = cursor++; if (!(index in state)) state[index] = initial;
        return [state[index], (value: any) => { state[index] = typeof value === 'function' ? value(state[index]) : value; }]; },
      useCallback: (fn: unknown) => fn, useMemo: (fn: () => unknown) => fn(), useEffect: (effect: () => void) => effects.push(effect),
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { ActivityIndicator: 'ActivityIndicator', FlatList: 'FlatList', Pressable: 'Pressable', RefreshControl: 'RefreshControl',
      Text: 'Text', TextInput: 'TextInput', View: 'View', StyleSheet: { create: (value: unknown) => value } },
    '@expo/vector-icons/Ionicons': { default: 'Icon', __esModule: true },
    'expo-router': { router: { canGoBack: () => false, replace: (route: string) => routes.push(route), push: (route: string) => routes.push(route) } },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    '../context/AuthContext': { useAuth: () => ({ token }) },
    '../context/BusinessContext': { useBusiness: () => ({ business: { nombre: 'Empresa actual', moneda: '$' } }) },
    '../theme/ThemeContext': { useTheme: () => ({ colors: {} }) },
    '../components/FormModal': { FormModal: 'FormModal' },
    '../components/SegmentedTabs': { SegmentedTabs: 'SegmentedTabs' },
    '../supplierCatalog/ui/SupplierCatalogScreen': { SupplierCatalogScreen: 'SupplierCatalogScreen' },
    '../components/CollectionFooter': { CollectionFooter: 'CollectionFooter' },
    '../hooks/usePagedCollection': { usePagedCollection: (fetch: (page: number) => Promise<any>) => {
      fetchCatalog = fetch;
      return { items: token === 'owner-one' ? products : [], loading: false, refreshing: false, error: null, hasMore, loadingMore,
        load: (refresh: boolean) => reloads.push(!!refresh), loadMore: (retry = false) => more.push(retry) };
    } },
    '../lib/api': { api: { products: async (sessionToken: string, options: { page: number }) => {
      const page = options.page; calls.push({ token: sessionToken, page });
      return { products: sessionToken === 'owner-one' ? products : [], meta: { currentPage: page, lastPage: 3, total: 120 } };
    } } },
    '../lib/format': { formatMoney: (price: number, symbol: string) => `${symbol} ${price}` },
  };
  const source = readFileSync(new URL('../../apps/mobile/src/screens/MyCatalogScreen.tsx', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports: any = {};
  runInNewContext(outputText, { exports, require: (key: string) => { assert.ok(key in modules, key); return modules[key]; } });
  const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children)] : [];
  const render = () => { cursor = 0; effects.length = 0; tree = exports.SalesArticlesScreen(); };
  const props = (type: string) => { const node = nodes(tree).find(item => item.type === type); assert.ok(node, type); return node.props; };
  render();
  return {
    products, calls, routes, reloads, more, render, props, fetch: (page = 1) => fetchCatalog(page),
    pagination(next: boolean, busy = false) { hasMore = next; loadingMore = busy; render(); },
    effects: () => effects.forEach(effect => effect()),
    switchAccount(value: string | null) { token = value; render(); },
    open(index = 0) { props('FlatList').renderItem({ item: products[index] }).props.onPress(); render(); },
    text: () => nodes(tree).filter(node => node.type === 'Text').map(node => node.props.children).flat().join(' '),
  };
}

test('Mi catálogo consulta la empresa con la sesión actual y filtra nombres, marcas, procedencias y códigos', async () => {
  const app = catalog();
  await app.fetch(); assert.deepEqual(app.calls, [{ token: 'owner-one', page: 1 }]);
  for (const [query, expected] of [['cafe', [1]], ['andes', [1]], ['bolivia', [1]], ['a-123', [1]], ['Litro', [2]], ['sin coincidencias', []]] as const) {
    app.props('TextInput').onChangeText(query); app.render();
    assert.deepEqual(app.props('FlatList').data.map((product: { id: number }) => product.id), expected);
  }
  app.props('TextInput').onChangeText(''); app.render();
  assert.equal(app.props('FlatList').data.length, 2);
  app.props('FlatList').refreshControl.props.onRefresh(); assert.deepEqual(app.reloads, [true]);
});

test('el detalle presenta precio cero con la moneda de la empresa y no conserva el producto de otra sesión', async () => {
  const app = catalog();
  app.open(); assert.equal(app.props('FormModal').visible, true); assert.match(app.text(), /\$ 0/);
  app.switchAccount('owner-two');
  assert.equal(app.props('FormModal').visible, false);
  assert.equal(app.props('FlatList').data.length, 0);
  assert.doesNotMatch(app.text(), /Café molido/);
  await app.fetch(); assert.deepEqual(app.calls, [{ token: 'owner-two', page: 1 }]);
  app.switchAccount(null); await app.fetch(); assert.deepEqual(app.calls, [{ token: 'owner-two', page: 1 }]);
});

test('las siguientes páginas llegan al catálogo y la búsqueda revisa los artículos aún no cargados', async () => {
  const app = catalog();
  const result = await app.fetch(3);
  assert.deepEqual(app.calls, [{ token: 'owner-one', page: 3 }]);
  assert.equal(result.meta.currentPage, 3); assert.equal(result.meta.total, 120);
  app.pagination(true);
  assert.match(app.text(), /\+/);
  app.props('FlatList').onEndReached(); assert.deepEqual(app.more, [false]);
  app.props('FlatList').ListFooterComponent.props.onRetry(); assert.deepEqual(app.more, [false, true]);
  app.props('TextInput').onChangeText('producto lejano'); app.render(); app.effects();
  assert.deepEqual(app.more, [false, true, false]);
  app.pagination(true, true); app.effects(); app.props('FlatList').onEndReached();
  assert.equal(app.more.length, 3);
  app.pagination(false); app.effects(); app.props('FlatList').onEndReached(); assert.equal(app.more.length, 3);
  assert.doesNotMatch(app.text(), /\+/);
});
