import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

test('Mi catálogo abre únicamente listas de proveedores y aísla formularios por empresa, sesión y rol', () => {
  let token = 'token-one', user = { id: 1, businessId: 10, role: 'admin' };
  let state: unknown[] = [], cursor = 0, identity = '', tree: any;
  const jsx = (type: unknown, props: unknown, key?: string) => ({ type, props, key });
  const modules: Record<string, any> = {
    react: { useState(initial: any) { const index = cursor++; if (!(index in state)) state[index] = initial;
      return [state[index], (value: unknown) => { state[index] = value; }]; } },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { View: 'View', Text: 'Text', Pressable: 'Pressable', StyleSheet: { create: (value: any) => value } },
    '@expo/vector-icons/Ionicons': { default: 'Icon', __esModule: true },
    'expo-router': { router: {} }, 'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    '../context/AuthContext': { useAuth: () => ({ token, user }) },
    '../theme/ThemeContext': { useTheme: () => ({ colors: {} }) },
    '../components/SegmentedTabs': { SegmentedTabs: 'Tabs' },
    '../supplierCatalog/ui/SupplierCatalogScreen': { SupplierCatalogScreen: 'Suppliers' },
    '../context/BusinessContext': {}, '../components/FormModal': {}, '../components/CollectionFooter': {}, '../hooks/usePagedCollection': {}, '../lib/api': {}, '../lib/format': {},
  };
  const source = readFileSync(new URL('../../apps/mobile/src/screens/MyCatalogScreen.tsx', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports: any = {};
  runInNewContext(outputText, { exports, require: (key: string) => { assert.ok(key in modules, key); return modules[key]; } });
  const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children)] : [];
  const render = () => { const root = exports.MyCatalogScreen(); if (root.key !== identity) { state = []; identity = root.key; }
    cursor = 0; tree = root.type(root.props); };
  const supplierWorkspace = () => nodes(tree).some(node => node.type === 'Suppliers');
  render(); assert.equal(supplierWorkspace(), true);
  assert.equal(nodes(tree).some(node => node.type === 'Tabs' || node.type === exports.SalesArticlesScreen), false);
  let previous = identity;
  user = { ...user, role: 'seller' }; render();
  assert.notEqual(identity, previous); assert.equal(supplierWorkspace(), true);
  previous = identity;
  user = { ...user, businessId: 20 }; render();
  assert.notEqual(identity, previous); assert.equal(supplierWorkspace(), true);
  previous = identity; token = 'token-two'; render(); assert.notEqual(identity, previous);
});
