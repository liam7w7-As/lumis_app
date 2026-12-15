import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { IMPORT_FIELDS } from '../../apps/mobile/src/supplierCatalog/import/model';
import type { CatalogScanPage, CatalogScanReviewProps, CatalogScanRow } from '../../apps/mobile/src/supplierCatalog/scan/types';

const scanPage = (id = 'page-1', pageNumber = 1): CatalogScanPage => ({ id, pageNumber, uri: 'file:///catalogo.png', name: 'catalogo.pdf', width: 800, height: 1100, sourceType: 'pdf', status: 'ready', error: null, warnings: [] });
const scanRows = (count = 1): CatalogScanRow[] => Array.from({ length: count }, (_, index) => ({ id: `row-${index + 1}`, rowNumber: index + 1, pageId: 'page-1', included: true,
  values: { name: `Artículo ${index + 1}`, sku: '', description: '', unit: '', brand: '', origin: '', supplierPrice: index ? '' : '0', salePrice: '' } }));
function review(overrides: Partial<CatalogScanReviewProps> = {}) {
  const state: unknown[] = [], effects: (() => void)[] = [], calls: [string, unknown?][] = [], notices: any[][] = [];
  let cursor = 0, tree: any;
  const props: CatalogScanReviewProps = {
    visible: true, title: 'Leer catálogo', pages: [scanPage()], rows: scanRows(), issues: [], ready: true, busy: false, reading: false, canRead: true, canSave: true,
    disabled: false, statusText: '', error: null, quotaText: 'Quedan 8 escaneos', onPdf: () => calls.push(['pdf']), onImages: source => calls.push(['images', source]),
    onRead: () => calls.push(['read']), onRetry: id => calls.push(['retry', id]), onRemove: id => calls.push(['remove', id]), onToggle: id => calls.push(['toggle', id]),
    onEdit: (id, values) => calls.push(['edit', { id, values }]), onSave: () => calls.push(['save']), onClose: () => calls.push(['close']), onDiscard: () => calls.push(['discard']), onCancel: () => calls.push(['pause']), ...overrides,
  };
  const jsx = (type: unknown, props: unknown, key?: string) => ({ type, props, key });
  const modules: Record<string, unknown> = {
    react: {
      useState(initial: any) { const index = cursor++; if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
        return [state[index], (value: any) => { state[index] = typeof value === 'function' ? value(state[index]) : value; }]; },
      useRef(initial: unknown) { const index = cursor++; if (!(index in state)) state[index] = { current: initial }; return state[index]; },
      useLayoutEffect(effect: () => void, deps: unknown[]) { const index = cursor++, previous = state[index] as unknown[] | undefined;
        if (!previous || deps.some((value, at) => !Object.is(value, previous[at]))) { state[index] = deps; effect(); } },
      useMemo: (value: () => unknown) => value(), useEffect: (effect: () => void) => effects.push(effect),
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { ActivityIndicator: 'ActivityIndicator', Image: 'Image', Pressable: 'Pressable', Text: 'Text', TextInput: 'TextInput', View: 'View', StyleSheet: { create: (value: any) => value } },
    '@expo/vector-icons/Ionicons': { default: 'Icon', __esModule: true },
    '../../components/FormModal': { FormModal: 'FormModal' }, '../../components/PrimaryButton': { PrimaryButton: 'PrimaryButton' },
    '../../lib/feedback': { feedback: { warning: (...args: any[]) => notices.push(args), error: (...args: any[]) => notices.push(args) } },
    '../../theme/ThemeContext': { useTheme: () => ({ colors: { primary: '#6040ff', error: '#ee5555' } }) }, '../import/model': { IMPORT_FIELDS },
  };
  const source = readFileSync(new URL('../../apps/mobile/src/supplierCatalog/scan/CatalogScanReview.tsx', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const exports: any = {};
  runInNewContext(outputText, { exports, Error, require: (key: string) => { assert.ok(key in modules, key); return modules[key]; } });
  const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children)] : [];
  const all = () => nodes(tree).flatMap(node => node.type === 'FormModal' ? [node, ...nodes(node.props.footer)] : [node]);
  const render = () => { cursor = 0; effects.length = 0; tree = exports.CatalogScanReview(props); };
  const main = () => all().find(node => node.type === 'FormModal').props;
  const find = (label: string) => { const node = all().find(value => value.props.accessibilityLabel === label || value.type === 'PrimaryButton' && value.props.title === label); assert.ok(node, label); return node.props; };
  const press = (label: string) => { const control = find(label); assert.equal(!!control.disabled, false, label); control.onPress(); render(); };
  render();
  return { props, calls, notices, main, all, find, press, render, effects: () => effects.forEach(effect => effect()),
    unmount() { effects.forEach(effect => { const stop = effect() as (() => void) | undefined; stop?.(); }); },
    text: () => all().filter(node => node.type === 'Text').flatMap(node => node.props.children).join(' ').replace(/\s+/g, ' '),
  };
}

test('PDF, galería y cámara delegan la selección; leer y guardar están fuera del scroll del formulario', () => {
  const screen = review();
  for (const label of ['Añadir PDF', 'Añadir Galería', 'Añadir Cámara', 'Leer páginas', 'Guardar artículos']) screen.press(label);
  assert.deepEqual(screen.calls, [['pdf'], ['images', 'library'], ['images', 'camera'], ['read'], ['save']]);
  assert.ok(screen.main().footer); assert.equal(screen.main().children.some((node: any) => node?.type === 'PrimaryButton'), false);
  assert.match(screen.text(), /necesita internet/); assert.match(screen.text(), /Quedan 8 escaneos/);
  assert.equal(screen.all().some(node => node.type === 'FlatList' || node.type === 'ScrollView'), false);
});

test('los bloques pueden pausarse y finalizarse parcialmente solo con una confirmación explícita', () => {
  const screen = review({ pdfProgress: { current: 11, total: 200, paused: true, skipped: 6 }, canSave: false,
    onContinuePdf: () => screen.calls.push(['continue-pdf']), onFinishPdf: () => screen.calls.push(['finish-pdf']) });
  screen.press('Continuar con el siguiente bloque');
  assert.deepEqual(screen.calls, [['continue-pdf']]);
  screen.press('Finalizar con lo leído');
  assert.equal(screen.calls.length, 1);
  assert.match(screen.notices[0][1], /desde la 11/);
  screen.notices[0][2][1].onPress();
  assert.deepEqual(screen.calls.at(-1), ['finish-pdf']);
  const active = review({ busy: true, pdfProgress: { current: 15, total: 200, paused: false, skipped: 6 } });
  active.press('Pausar lectura');
  assert.deepEqual(active.calls, [['pause']]);
});

test('al cambiar grupo vuelve al encabezado y conserva el scroll al editar una fila', () => {
  const screen = review({ rows: scanRows(45) }), calls: any[] = [];
  screen.main().scrollRef.current = { scrollTo: (value: unknown) => calls.push(value) };
  screen.all().find(node => node.props.onLayout && node.type === 'View').props.onLayout({ nativeEvent: { layout: { y: 340 } } });
  screen.press('Siguiente grupo de artículos'); assert.equal(calls.length, 1); assert.equal(calls[0].y, 340);
  screen.press('Editar artículo 21'); screen.find('Nombre del artículo').onChangeText('Campo que edito'); screen.render();
  assert.equal(calls.length, 1);
});

test('la revisión monta veinte filas y permite saltar al final o al primer error sin recorrer cien productos', () => {
  const screen = review({ rows: scanRows(100), issues: [{ rowId: 'row-67', rowNumber: 67, field: 'name', message: 'Revisa el nombre.' }] });
  assert.equal(screen.all().filter(node => node.props.accessibilityRole === 'checkbox').length, 20);
  screen.press('Último grupo de artículos'); assert.ok(screen.find('Incluir artículo 81')); assert.ok(screen.find('Editar artículo 100'));
  screen.press('Primer grupo de artículos'); assert.ok(screen.find('Editar artículo 1'));
  screen.press('Ir al primer artículo con errores'); assert.ok(screen.find('Editar artículo 67')); assert.match(screen.text(), /Revisa el nombre/);
  screen.press('Siguiente grupo de artículos'); assert.ok(screen.find('Editar artículo 81'));
});

test('edita los ocho campos sin confundir el precio cero con un dato ausente y permite excluir filas', () => {
  const screen = review(); screen.press('Editar artículo 1');
  const inputs = screen.all().filter(node => node.type === 'TextInput'); assert.equal(inputs.length, 8);
  assert.equal(screen.find('Precio del proveedor').value, '0'); assert.equal(screen.find('Precio de venta').value, '');
  screen.find('Nombre del artículo').onChangeText('Otro nombre'); screen.render();
  screen.find('Marca').onChangeText('Lumis'); screen.render(); screen.press('Aplicar cambios');
  const edit = screen.calls.find(([kind]) => kind === 'edit')?.[1] as { id: string; values: Record<string, string> };
  assert.equal(edit.id, 'row-1'); assert.equal(edit.values.name, 'Otro nombre'); assert.equal(edit.values.brand, 'Lumis');
  assert.equal(edit.values.supplierPrice, '0'); assert.equal(edit.values.salePrice, '');
  screen.press('Incluir artículo 1'); assert.deepEqual(screen.calls.at(-1), ['toggle', 'row-1']);
});

test('preparación, lectura, recuperación y permisos bloquean acciones; la lectura puede pausarse', () => {
  for (const change of [{ busy: true }, { disabled: true }, { ready: false }, { reading: true }]) {
    const screen = review(change); assert.equal(screen.find('Añadir PDF').disabled, true); assert.equal(screen.find('Guardar artículos').disabled, true);
    assert.equal(screen.find('Editar artículo 1').disabled, true); screen.find('Guardar artículos').onPress(); assert.equal(screen.calls.length, 0);
  }
  const reading = review({ reading: true, statusText: 'Leyendo hoja 3 de 4' });
  reading.press('Pausar lectura'); assert.deepEqual(reading.calls, [['pause']]); assert.match(reading.text(), /Leyendo hoja 3 de 4/);
  const noQuota = review({ canRead: false, canSave: false });
  assert.equal(noQuota.find('Leer páginas').disabled, true); assert.equal(noQuota.find('Guardar artículos').disabled, true);
});

test('aplicar una corrección espera al disco, evita doble envío y conserva el texto si falla', async () => {
  let reject!: (problem: Error) => void, saves = 0;
  const screen = review({ onEdit: async () => { saves++; await new Promise<void>((_resolve, fail) => { reject = fail; }); } });
  screen.press('Editar artículo 1'); screen.find('Nombre del artículo').onChangeText('Texto corregido'); screen.render();
  screen.press('Aplicar cambios'); screen.find('Aplicar cambios').onPress();
  assert.equal(saves, 1); assert.equal(screen.find('Aplicar cambios').loading, true); assert.equal(screen.find('Nombre del artículo').editable, false);
  reject(new Error('No se pudo escribir en este teléfono.')); await new Promise(resolve => setImmediate(resolve)); screen.render();
  assert.equal(screen.find('Nombre del artículo').value, 'Texto corregido'); assert.equal(screen.find('Aplicar cambios').disabled, false);
  assert.match(screen.notices[0][1], /este teléfono/);
  screen.props.onEdit = async () => { saves++; }; screen.render(); screen.press('Aplicar cambios');
  await new Promise(resolve => setImmediate(resolve)); screen.render(); assert.equal(saves, 2);
  assert.equal(screen.all().some(node => node.type === 'FormModal' && /^Editar artículo/.test(node.props.title) && node.props.visible), false);
});

test('páginas con miniatura muestran advertencias, se reintentan individualmente y se quitan con confirmación', () => {
  const pages = [scanPage(), ...Array.from({ length: 7 }, (_, index) => scanPage(`page-${index + 2}`, index + 2))];
  pages[0] = { ...pages[0], status: 'error', error: 'No se pudo leer esta hoja.', warnings: ['La foto está borrosa.'] };
  const screen = review({ pages });
  assert.equal(screen.all().filter(node => node.type === 'Image').length, 6); assert.match(screen.text(), /foto está borrosa/);
  screen.press('Reintentar hoja 1 de catalogo.pdf'); assert.deepEqual(screen.calls, [['retry', 'page-1']]);
  screen.press('Quitar hoja 1 de catalogo.pdf'); assert.equal(screen.calls.length, 1);
  assert.match(screen.notices[0][1], /ya guardados.*conservarán/);
  screen.notices[0][2].find((action: any) => action.style === 'destructive').onPress();
  assert.deepEqual(screen.calls.at(-1), ['remove', 'page-1']);
  screen.press('Último grupo de páginas'); assert.equal(screen.all().filter(node => node.type === 'Image').length, 2);
});

test('cerrar delega la conservación al lector y descartar requiere una acción explícita', () => {
  const screen = review(); screen.main().onClose(); assert.deepEqual(screen.calls, [['close']]);
  screen.press('Descartar borrador de escaneo'); assert.equal(screen.calls.length, 1);
  assert.match(screen.notices[0][1], /borrador.*ya guardaste.*conservarán/);
  screen.notices[0][2].find((action: any) => action.style === 'destructive').onPress();
  assert.deepEqual(screen.calls.at(-1), ['discard']);
  assert.doesNotMatch(screen.text(), /Puedes salir y continuar después/);
  const failedPdf = review({ pages: [], rows: [], hasDraft: true, error: 'PDF dañado.' });
  assert.equal(failedPdf.find('Descartar borrador de escaneo').disabled, false);
});

test('un borrador ilegible permite reintentar y descartar con confirmación sin habilitar la importación', () => {
  const actions: string[] = [], screen = review({ ready: false, pages: [], rows: [], recovery: true, error: 'No se pudo leer el borrador.', onRecover: () => { actions.push('recover'); } });
  assert.equal(screen.find('Añadir PDF').disabled, true); assert.equal(screen.find('Guardar artículos').disabled, true);
  screen.press('Reintentar abrir el borrador'); assert.deepEqual(actions, ['recover']);
  screen.press('Descartar borrador de escaneo'); assert.equal(screen.calls.length, 0);
  screen.notices[0][2].find((action: any) => action.style === 'destructive').onPress(); assert.deepEqual(screen.calls, [['discard']]);
});

test('confirmar un descarte de una revisión cerrada no ejecuta acciones en la pantalla anterior', () => {
  const screen = review(); screen.press('Descartar borrador de escaneo');
  const previous = screen.notices[0][2].find((action: any) => action.style === 'destructive').onPress;
  screen.unmount(); previous(); assert.equal(screen.calls.length, 0);
});
