import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type { SupplierCatalogOperation } from '../../apps/api/src/contracts/supplierCatalog';
import * as coordinator from '../../apps/mobile/src/supplierCatalog/updates/coordinator';
import * as updateModel from '../../apps/mobile/src/supplierCatalog/updates/model';

function app(options: { role?: 'admin' | 'seller'; readOnly?: boolean; blocked?: string; deferred?: boolean; empty?: boolean } = {}) {
  const state: unknown[] = []; let cursor = 0, tree: any, id = 0;
  const cleanup: (() => void)[] = [];
  const writes: SupplierCatalogOperation[] = [], draftKeys: (string | undefined)[] = [], discards: string[] = [], notices: any[] = [];
  let resolve: (() => void) | undefined;
  const deferred = new Promise<void>(done => { resolve = done; });
  const supplier = { id: 's', name: 'Proveedor Andes', contact: 'Ana', phone: '', email: '', notes: '', version: 2 };
  const catalog = { id: 'c', supplierId: 's', name: 'Lista diciembre', currency: 'Bs.', source: 'manual', sourceName: '', version: 7, updatedAt: '' };
  const item = { id: 'p', catalogId: 'c', sku: '001', name: 'Café', brand: 'Andes', origin: 'Bolivia', unit: 'kg', description: 'Tostado', supplierPrice: 12, salePrice: 20 };
  const pending: SupplierCatalogOperation[] = [
    { id: 'blocked', kind: 'save-supplier', expectedVersion: 2, supplier },
    { id: 'uncertain', kind: 'save-items', expectedVersion: 7, catalogId: 'c', items: [item] },
  ];
  const props = { ready: true, snapshot: { suppliers: [supplier], catalogs: [catalog], items: [item] },
    canManage: options.role !== 'seller' && !options.readOnly && !options.blocked, readOnly: !!options.readOnly || options.role === 'seller' || !!options.blocked,
    pendingCount: options.blocked ? 2 : 0, pendingOperations: options.blocked ? pending : [], blockedOperationId: options.blocked || null,
    syncing: false, error: options.blocked ? 'Conflicto: el catálogo cambió en otro teléfono.' : null,
    refresh: async () => {}, discardOperation: async (operationId: string) => { discards.push(operationId); },
    enqueue: async (operation: SupplierCatalogOperation, draftKey?: string) => { writes.push(operation); draftKeys.push(draftKey); if (options.deferred) await deferred; },
  };
  const jsx = (type: unknown, props: unknown, key?: string) => ({ type, props, key });
  if (options.empty) { props.snapshot.suppliers = []; props.snapshot.catalogs = []; props.snapshot.items = []; }
  const modules: Record<string, unknown> = {
    react: {
      useState(initial: any) { const index = cursor++; if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
        return [state[index], (value: any) => { state[index] = typeof value === 'function' ? value(state[index]) : value; }]; },
      useRef(initial: any) { const index = cursor++; if (!(index in state)) state[index] = { current: initial }; return state[index]; },
      useMemo: (value: () => unknown) => value(),
      useLayoutEffect: (effect: () => void) => effect(),
      useEffect(effect: () => void | (() => void), deps: unknown[]) { const index = cursor++; if (index in state) return; state[index] = deps; const stop = effect(); if (stop) cleanup.push(stop); },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': Object.fromEntries(['ActivityIndicator', 'FlatList', 'Pressable', 'RefreshControl', 'Text', 'TextInput', 'View'].map(name => [name, name]).concat([['StyleSheet', { create: (value: any) => value }] as any])),
    '@expo/vector-icons/Ionicons': { default: 'Icon', __esModule: true },
    '../ids': { createSupplierCatalogId: () => `operation-${++id}` },
    '../SupplierCatalogProvider': { useSupplierCatalog: () => props },
    '../import/SupplierCatalogImport': { SupplierCatalogImport: 'Importer' },
    '../scan/SupplierCatalogAiImport': { SupplierCatalogAiImport: 'AiImporter' },
    '../pricing/SupplierCatalogPricing': { SupplierCatalogPricing: 'Pricing' }, '../export/SupplierCatalogExport': { SupplierCatalogExport: 'Export' },
    '../updates/SupplierCatalogUpdateReview': { SupplierCatalogUpdateReview: 'UpdateReview' }, '../updates/coordinator': coordinator, '../updates/model': updateModel,
    '../../context/AuthContext': { useAuth: () => ({ user: { role: options.role || 'admin' } }) },
    '../../context/BusinessContext': { useBusiness: () => ({ business: { moneda: 'Bs.' } }) },
    '../../theme/ThemeContext': { useTheme: () => ({ colors: { primary: '#6040ff' } }) },
    '../../components/FormModal': { FormModal: 'FormModal' }, '../../components/PrimaryButton': { PrimaryButton: 'PrimaryButton' },
    '../../lib/feedback': { feedback: Object.fromEntries(['success', 'error', 'warning'].map(kind => [kind, (...args: any[]) => notices.push({ kind, args })])) },
    '../../lib/format': { formatMoney: (value: number, currency: string) => `${currency} ${value}`, formatDate: (value: string) => value.slice(0, 10) },
    './catalogFormModel': { catalogSearchKey: (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim() },
    './SupplierCatalogForms': { SupplierEditor: 'SupplierEditor', SupplierCatalogEditor: 'CatalogEditor', SupplierItemEditor: 'ItemEditor' },
    './SupplierCatalogQuickImport': { SupplierCatalogQuickImport: 'QuickImport' },
  };
  const source = readFileSync(new URL('../../apps/mobile/src/supplierCatalog/ui/SupplierCatalogScreen.tsx', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports: any = {};
  runInNewContext(outputText, { exports, require: (key: string) => { assert.ok(key in modules, key); return modules[key]; } });
  const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children)] : [];
  const all = (node = tree): any[] => nodes(node).flatMap(value => value.type === 'FlatList' ? [value, ...nodes(value.props.ListHeaderComponent)] : [value]);
  const find = (type: string) => { const node = all().find(value => value.type === type); assert.ok(node, type); return node.props; };
  const render = () => { cursor = 0; tree = exports.SupplierCatalogScreen(); };
  const row = (index = 0) => { const list = find('FlatList'); return list.renderItem({ item: list.data[index] }); };
  const press = (label: string) => { const node = all().find(value => value.props.accessibilityLabel === label || value.type === 'PrimaryButton' && value.props.title === label); assert.ok(node, label); node.props.onPress(); render(); };
  render();
  return { writes, draftKeys, discards, notices, props, supplier, catalog, item, render, find, all, row, press, resolve: () => resolve?.(), unmount: () => cleanup.forEach(stop => stop()),
    async confirmImport() {
      const modal = find('UpdateReview'), request = modal.request;
      const plan = updateModel.compareCatalogUpdate(request.catalog.id, request.incoming, request.items);
      await modal.onConfirm({ expectedVersion: request.catalog.version, baselineFingerprint: updateModel.catalogUpdateFingerprint(request.catalog, request.items), items: plan.items, inactiveItemIds: plan.inactiveItemIds }); render();
    },
    open() { row().props.onPress(); render(); },
    text(node = tree): string { return nodes(node).filter(value => value.type === 'Text').flatMap(value => value.props.children).join(' ').replace(/\s+/g, ' '); },
  };
}

test('el administrador organiza proveedores, catálogos y artículos; guarda con su versión y mantiene SKU', async () => {
  const screen = app();
  screen.press('Ver proveedores');
  screen.press('Nuevo proveedor');
  await screen.find('SupplierEditor').onSave({ ...screen.supplier, id: 'new' }, 0);
  assert.equal(screen.writes[0].kind, 'save-supplier'); assert.equal(screen.writes[0].expectedVersion, 0);
  screen.find('SupplierEditor').onClose(); screen.render();
  // Return to the fixture supplier and catalog after the newly selected supplier disappears from this static test snapshot.
  screen.open(); screen.open();
  assert.match(screen.text(screen.row()), /Costo: Bs\. 12/);
  screen.open();
  await screen.find('ItemEditor').onSave({ ...screen.item, salePrice: 0 }, 7);
  assert.equal(screen.writes[1].expectedVersion, 7);
  assert.equal(screen.writes[1].kind, 'save-items');
  assert.equal((screen.writes[1] as Extract<SupplierCatalogOperation, { kind: 'save-items' }>).items[0].sku, '001');
  assert.match(screen.notices[0].args[1], /este teléfono/);
});

test('el vendedor consulta los artículos sin costos ni controles de edición o importación', () => {
  const screen = app({ role: 'seller' }); screen.open();
  assert.equal(screen.all().some(node => node.type === 'PrimaryButton'), false);
  assert.doesNotMatch(screen.text(screen.row()), /Costo|12/);
  screen.open();
  assert.equal(screen.find('Importer').visible, false);
  assert.equal(screen.find('AiImporter').visible, false);
  assert.doesNotMatch(screen.text(), /Costo del proveedor|12/);
  assert.equal(screen.all().some(node => node.type === 'ItemEditor'), false);
});

test('la licencia vencida conserva consulta de costos del administrador sin permitir modificaciones', () => {
  const screen = app({ readOnly: true }); screen.open();
  assert.match(screen.text(screen.row()), /Costo: Bs\. 12/);
  assert.equal(screen.all().some(node => node.type === 'PrimaryButton'), false);
  screen.open(); assert.match(screen.text(), /Costo del proveedor/);
  assert.equal(screen.find('Importer').visible, false);
});

test('la importación encola artículos y procedencia del archivo en una sola operación atómica', async () => {
  const screen = app(); screen.open(); screen.press('Importar archivo');
  assert.equal(screen.find('Importer').visible, true);
  assert.equal(screen.find('Importer').existingItems.length, 1);
  const importing = screen.find('Importer').onImport([{ ...screen.item, id: 'p2', sku: '002' }], { type: 'xlsx', name: 'precios.xlsx' }); screen.render();
  assert.equal(screen.writes.length, 0); await screen.confirmImport(); await importing;
  assert.equal(screen.writes.length, 1); assert.equal(screen.writes[0].kind, 'update-list');
  const operation = screen.writes[0] as Extract<SupplierCatalogOperation, { kind: 'update-list' }>;
  assert.equal(operation.expectedVersion, 7); assert.equal(operation.catalogId, 'c');
  assert.equal(operation.source?.name, 'precios.xlsx'); assert.equal(operation.items[0].sku, '002');
});

test('el escaneo PDF o fotos conserva la fuente y borra su borrador en el mismo guardado local', async () => {
  const screen = app(); screen.open(); screen.press('Leer PDF o fotos');
  assert.equal(screen.find('AiImporter').visible, true);
  assert.equal(screen.find('AiImporter').existingItems.length, 1);
  const importing = screen.find('AiImporter').onImport([{ ...screen.item, id: 'p2' }], { type: 'pdf', name: 'catalogo.pdf' }, 'scan-draft-key'); screen.render();
  assert.equal(screen.writes.length, 0); await screen.confirmImport(); await importing;
  assert.equal(screen.writes.length, 1); assert.equal(screen.writes[0].kind, 'update-list');
  const operation = screen.writes[0] as Extract<SupplierCatalogOperation, { kind: 'update-list' }>;
  assert.equal(operation.source?.type, 'pdf'); assert.equal(operation.source?.name, 'catalogo.pdf');
  assert.equal(screen.draftKeys[0], 'scan-draft-key');
  screen.catalog.source = 'images'; screen.render();
  const headerText = screen.find('FlatList').ListHeaderComponent;
  assert.match(screen.text(headerText), /Imágenes/);
});

test('cancelar comparación conserva la revisión y retirar permisos rechaza la promesa pendiente', async () => {
  const screen = app(); screen.open();
  let importing = screen.find('Importer').onImport([{ ...screen.item, id: 'new' }], { type: 'csv', name: 'lista.csv' }); screen.render();
  const cancelled = assert.rejects(importing, coordinator.isCatalogUpdateCancelled); screen.find('UpdateReview').onClose(); await cancelled;
  assert.equal(screen.writes.length, 0);
  importing = screen.find('Importer').onImport([{ ...screen.item, id: 'new' }], { type: 'csv', name: 'lista.csv' }); screen.render();
  const denied = assert.rejects(importing, coordinator.isCatalogUpdateCancelled);
  screen.props.canManage = false; screen.props.readOnly = true; screen.render(); await denied;
  assert.equal(screen.writes.length, 0);
});

test('datos recientes bloquean confirmar una comparación anterior y exportar sigue disponible en consulta', async () => {
  const screen = app(); screen.open();
  const importing = screen.find('Importer').onImport([{ ...screen.item, id: 'new' }], { type: 'csv', name: 'lista.csv' }); screen.render();
  screen.catalog.version++; screen.render();
  await assert.rejects(screen.confirmImport(), /catálogo cambió/); assert.equal(screen.writes.length, 0);
  const cancelled = assert.rejects(importing, coordinator.isCatalogUpdateCancelled); screen.find('UpdateReview').onClose(); await cancelled;
  const readOnly = app({ role: 'seller' }); readOnly.open(); readOnly.press('Exportar PDF');
  assert.equal(readOnly.find('Export').visible, true); assert.equal(readOnly.find('Pricing').visible, false);
});

test('solo un rechazo definitivo permite descartar y siempre pide confirmación', async () => {
  const screen = app({ blocked: 'blocked' }); screen.press('Revisar cambios pendientes');
  const actions = screen.all().filter(node => node.props.accessibilityLabel === 'Descartar este cambio local');
  assert.equal(actions.length, 1); assert.equal(screen.discards.length, 0);
  actions[0].props.onPress();
  const warning = screen.notices.find(notice => notice.kind === 'warning');
  assert.match(warning.args[1], /cambios locales relacionados/); assert.equal(screen.discards.length, 0);
  await warning.args[2].find((value: any) => value.style === 'destructive').onPress();
  assert.deepEqual(screen.discards, ['blocked']);
});

test('una confirmación tardía al cambiar de sesión no muestra éxito de la cuenta anterior', async () => {
  const screen = app({ deferred: true }); screen.press('Ver proveedores'); screen.press('Nuevo proveedor');
  const saving = screen.find('SupplierEditor').onSave(screen.supplier, 2);
  screen.unmount(); screen.resolve(); await saving;
  assert.equal(screen.notices.length, 0);
});

test('las cuatro acciones aparecen al entrar, sin crear proveedor ni catálogo', () => {
  const screen = app({ empty: true });
  for (const label of ['Importar archivo', 'Leer PDF o fotos', 'Precios', 'Exportar PDF']) assert.ok(screen.all().some(node => node.props.accessibilityLabel === label));
  assert.equal(screen.all().some(node => node.type === 'PrimaryButton' && node.props.title === 'Nuevo proveedor'), false);
  screen.press('Importar archivo'); assert.equal(screen.find('QuickImport').mode, 'file'); assert.equal(screen.writes.length, 0);
  screen.find('QuickImport').onClose(); screen.render();
  screen.press('Leer PDF o fotos'); assert.equal(screen.find('QuickImport').mode, 'scan'); assert.equal(screen.writes.length, 0);
});

test('desde el inicio se elige una lista para precios o exportación sin entrar al proveedor', () => {
  const screen = app();
  screen.press('Precios'); screen.press('Seleccionar catálogo Lista diciembre');
  assert.equal(screen.find('Pricing').visible, true);
  const exporting = app({ role: 'seller' }); exporting.press('Exportar PDF'); exporting.press('Seleccionar catálogo Lista diciembre');
  assert.equal(exporting.find('Export').visible, true); assert.equal(exporting.writes.length, 0);
});
