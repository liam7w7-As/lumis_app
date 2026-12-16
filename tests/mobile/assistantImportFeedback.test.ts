import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as status from '../../apps/mobile/src/assistantImport/status';

const progress: status.ImportReadingProgress = { stage: 'reading', page: 2, pageCount: 15, completedPages: 1, total: 0 };
const pending = ['La lectura todavía no ha terminado.', 'Elige el destino: Mi catálogo, Artículos o Recepción.', 'No hay productos seleccionados para guardar.'];
function review(overrides: Record<string, unknown> = {}): any {
  return { id: 'import-1', mode: 'purchase', sourceName: 'Lista de precios.pdf', total: 0, included: 0, rows: [], page: 1, pageSize: 20,
    settings: { destination: null, supplierName: '', catalogName: 'Lista', currency: 'Bs.' }, photos: 0, duplicateCount: 0,
    complete: false, saved: null, partial: false, ready: false, pending: 0, issues: pending, ...overrides };
}
const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children)] : [];
const text = (node: any): string => Array.isArray(node) ? node.map(text).join(' ') : node?.props ? text(node.props.children) : node == null || typeof node === 'boolean' ? '' : String(node);
function component(file: string) {
  const styles = { primary: '#5842f4', text: '#111', muted: '#888', surface: '#fff', border: '#ddd', error: '#ff0000' };
  const source = readFileSync(new URL('../../apps/mobile/src/assistantImport/' + file, import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const jsx = (type: unknown, props: unknown) => ({ type, props });
  const modules: Record<string, unknown> = {
    react: { useState: (initial: unknown) => [initial, () => {}], useEffect() {} },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { ...Object.fromEntries(['View', 'Image', 'Text', 'Pressable', 'ActivityIndicator'].map(name => [name, name])), StyleSheet: { create: (value: unknown) => value, hairlineWidth: .5 } },
    '@expo/vector-icons/Ionicons': { __esModule: true, default: 'Icon' },
    '../../../api/src/contracts/assistantInventory': { assistantInventoryLabels: { supplier_catalog: 'Mi catálogo', articles: 'Artículos', reception: 'Recepción' } },
    '../lib/api': {}, '../theme/ThemeContext': { useTheme: () => ({ colors: styles }) },
    '../components/PrimaryButton': { PrimaryButton: 'Button' }, './status': status,
  };
  const exports: any = {};
  runInNewContext(code, { exports, AbortController, require: (name: string) => { assert.ok(name in modules, name); return modules[name]; } });
  return exports;
}
const props = (value: any, extra: Record<string, unknown> = {}) => ({ review: value, token: 'test', busy: false, reading: false, progress: '',
  onPage() {}, onConfirm() {}, onRead() {}, onPause() {}, onPrompt() {}, ...extra });

test('durante una lectura no convierte los datos pendientes en errores ni muestra un falso resultado de cero productos', () => {
  const { AssistantImportReview } = component('AssistantImportReview.tsx');
  const tree = AssistantImportReview(props(review(), { reading: true, progressInfo: progress, progress: 'Leyendo página 2 de 15…' }));
  assert.match(text(tree), /Estamos trabajando/);
  assert.match(text(tree), /Leyendo página 2 de 15/);
  for (const issue of pending) assert.doesNotMatch(text(tree), new RegExp(issue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.doesNotMatch(text(tree), /0 productos|¿Dónde quieres registrar/);
  assert.ok(!nodes(tree).some(node => node.props.title === 'Confirmar guardado'));
  assert.ok(nodes(tree).some(node => node.type === 'ActivityIndicator'));
  assert.ok(!nodes(tree).some(node => node.type === 'Text' && JSON.stringify(node.props.style).includes('#ff0000')));
});

test('una pausa explica cómo continuar y no conserva el texto obsoleto de Leyendo', () => {
  const { AssistantImportReview } = component('AssistantImportReview.tsx');
  let resumed = 0;
  const tree = AssistantImportReview(props(review(), { progress: 'Leyendo página 2 de 15…', progressInfo: progress,
    notice: { kind: 'info', title: 'Lectura en pausa', message: 'El avance se conserva. Puedes continuar.' }, onRead: () => { resumed++; } }));
  assert.match(text(tree), /Lectura en pausa/);
  assert.doesNotMatch(text(tree), /Leyendo página|No hay productos seleccionados/);
  nodes(tree).find(node => node.props.title === 'Continuar lectura')!.props.onPress();
  assert.equal(resumed, 1);
});

test('al terminar sin productos informa el resultado y ofrece otro archivo, sin mostrar un guardado imposible', () => {
  const { AssistantImportReview } = component('AssistantImportReview.tsx');
  let files = 0;
  const tree = AssistantImportReview(props(review({ complete: true }), { onNewFile: () => { files++; } }));
  assert.match(text(tree), /Lectura terminada sin productos/);
  assert.ok(!nodes(tree).some(node => node.props.title === 'Confirmar guardado'));
  assert.doesNotMatch(text(tree), /Elige el destino|No hay productos seleccionados/);
  nodes(tree).find(node => node.props.title === 'Elegir otro archivo')!.props.onPress();
  assert.equal(files, 1);
});

test('después de leer pide solo el siguiente dato y permite verificar una confirmación incierta', () => {
  const { AssistantImportReview } = component('AssistantImportReview.tsx');
  const draft = review({ complete: true, total: 2, included: 2, pending: 2 });
  const tree = AssistantImportReview(props(draft));
  assert.equal((text(tree).match(/¿Dónde quieres registrar/g) ?? []).length, 1);
  assert.doesNotMatch(text(tree), /Elige el destino:|No hay productos/);
  const uncertain = AssistantImportReview(props(draft, { saveUncertain: true, notice: status.importFailureNotice({ code: 'TIMEOUT', status: 0 }, 'saving', progress, true) }));
  const button = nodes(uncertain).find(node => node.props.title === 'Verificar guardado');
  assert.equal(button?.props.disabled, false);
  assert.match(text(uncertain), /sin duplicar/);
});

test('el progreso usa páginas realmente procesadas y puede minimizarse sin cancelar la lectura', () => {
  const { AssistantImportActivity } = component('AssistantImportActivity.tsx');
  let minimized = 0, paused = 0;
  const tree = AssistantImportActivity({ activity: { id: 'import-1', fileName: 'Lista.pdf', stage: 'reading', message: 'Leyendo página 2 de 15…', progress },
    onMinimize: () => { minimized++; }, onPause: () => { paused++; } });
  const bar = nodes(tree).find(node => node.props.accessibilityRole === 'progressbar');
  assert.equal(bar?.props.accessibilityValue.now, 6);
  nodes(tree).find(node => node.props.title === 'Ver progreso en el chat')!.props.onPress();
  assert.equal(minimized, 1); assert.equal(paused, 0);
  assert.ok(!nodes(tree).some(node => node.type === 'Modal'), 'El indicador no debe crear una ventana nativa que pause el lector.');
});

test('los mensajes identifican la página, conservan el avance y no afirman un guardado que no se confirmó', () => {
  const interrupted = status.importFailureNotice({ code: 'NETWORK_ERROR', status: 0 }, 'reading', { ...progress, total: 7 });
  assert.match(interrupted.message, /página 2/); assert.match(interrupted.message, /7 productos/); assert.match(interrupted.message, /conservan/);
  const pendingScan = status.importFailureNotice({ code: 'SCAN_PENDING', status: 409 }, 'reading', progress);
  assert.match(pendingScan.message, /todavía está procesando/); assert.equal(pendingScan.kind, 'info');
  const server = status.importFailureNotice({ message: 'FileSystemFileHandle.readBytes: Bad file descriptor' }, 'reading', progress);
  assert.doesNotMatch(server.message, /FileSystem|descriptor/);
  const unknown = status.importFailureNotice({ code: 'TIMEOUT' }, 'saving', progress, true);
  assert.match(unknown.message, /puede haberse guardado/); assert.match(unknown.message, /Verificar guardado/);
  assert.doesNotMatch(unknown.message, /No se guardó/);
  assert.equal(status.importFailureNotice({}, 'checking', progress).action, 'refresh');
  assert.match(status.importFailureNotice({status:403,code:'CATALOG_ACCESS_DENIED',message:'Solo el administrador puede leer este catálogo.'},'checking').message,/Solo el administrador/);
  assert.match(status.importFailureNotice({status:409},'checking').title,/revisión cambió/);
});
