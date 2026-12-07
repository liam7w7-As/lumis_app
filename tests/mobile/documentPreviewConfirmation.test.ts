import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { getOfflineGateway, setOfflineGateway, type Gateway } from '../../apps/mobile/src/offline/bridge';
import { watchDocumentConfirmation } from '../../apps/mobile/src/lib/documentConfirmation';

const settle = () => new Promise(resolve => setImmediate(resolve));
const deferred = <T = void>() => { let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
type DocumentCall = { number: string | number; token: string; index: number };
function preview(options: { source?: (call: DocumentCall) => Promise<void>; generate?: (call: DocumentCall) => Promise<void> } = {}) {
  const hooks: any[] = [], layouts: (() => void)[] = [], effects: (() => void)[] = [], cleanups: (() => void)[] = [];
  const listeners = new Set<() => void>();
  let number: string | number = 'P-LOCAL-1', cursor = 0, tree: any, active = true;
  let focus: { fn: () => () => void; stop?: () => void } | undefined;
  let sourceGate = options.source ?? (async () => {}), generateGate = options.generate ?? (async () => {});
  let availability = async () => true, sharing = async () => {};
  const sources: DocumentCall[] = [], generations: (DocumentCall & { fileName: string })[] = [], shares: any[] = [], notices: any[] = [];
  const auth = { token: 'token-one' };
  const gateway = { status: () => ({ online: true, syncing: false, pending: 1, errors: 0, preparing: false }),
    request: async () => ({ quote: { number } }),
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  } satisfies Gateway & { subscribe(listener: () => void): () => void };
  setOfflineGateway(gateway, auth.token);
  const loadDocument = async (token: string) => {
    const call = { number, token, index: sources.length }; sources.push(call); await sourceGate(call);
    return { html: 'quote:' + call.number, fileName: `Cotizacion-David-${call.number}.pdf`, title: 'Cotización #' + call.number,
      warnings: [], confirmation: { kind: 'quote', id: 1796329037405000, number: call.number } };
  };
  const react: any = {
    useState(initial: any) { const index = cursor++; if (!(index in hooks)) hooks[index] = typeof initial === 'function' ? initial() : initial;
      return [hooks[index], (value: any) => { hooks[index] = typeof value === 'function' ? value(hooks[index]) : value; }]; },
    useRef(initial: any) { const index = cursor++; if (!(index in hooks)) hooks[index] = { current: initial }; return hooks[index]; },
    useMemo(fn: () => any, deps: unknown[]) { const index = cursor++, previous = hooks[index];
      if (!previous || deps.some((value, at) => !Object.is(value, previous.deps[at]))) hooks[index] = { deps, value: fn() }; return hooks[index].value; },
    useCallback(fn: any, deps: unknown[]) { return react.useMemo(() => fn, deps); },
    useLayoutEffect(fn: () => void | (() => void), deps: unknown[]) { const index = cursor++, previous = hooks[index];
      if (!previous || deps.some((value, at) => !Object.is(value, previous[at]))) {
        hooks[index] = deps; layouts.push(() => { cleanups[index]?.(); cleanups[index] = fn() ?? (() => {}); });
      } },
  };
  const jsx = (type: unknown, props: any) => ({ type, props });
  const modules: Record<string, any> = {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx },
    'react-native': { ActivityIndicator: 'ActivityIndicator', Pressable: 'Pressable', Text: 'Text', View: 'View', StyleSheet: { hairlineWidth: 1, create: (value: any) => value } },
    '@expo/vector-icons/Ionicons': { default: 'Icon', __esModule: true },
    'expo-router': { router: { back() {} }, useFocusEffect(fn: () => () => void) {
      if (focus?.fn === fn) return;
      effects.push(() => { focus?.stop?.(); focus = { fn, stop: active ? fn() : undefined }; });
    } },
    'expo-print': { printAsync: async () => {} },
    'expo-sharing': { isAvailableAsync: () => availability(), shareAsync: async (uri: string, props: any) => { shares.push({ uri, props }); await sharing(); } },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    '../context/AuthContext': { useAuth: () => auth }, '../theme/ThemeContext': { useTheme: () => ({ colors: {} }) },
    '../tutorials/TutorialElements': { TutorialTarget: 'TutorialTarget', TutorialHelpButton: 'TutorialHelpButton', useTutorialAvailability() {}, withTutorial: (value: any) => value },
    '../lib/pdfFile': { assertPdfAvailable(pdf: any) { assert.ok(pdf.uri && pdf.base64); },
      generatePdfFile: async (html: string, fileName: string) => {
        const source = sources.findLast(call => html === 'quote:' + call.number)!;
        const call = { ...source, fileName }; generations.push(call); await generateGate(call);
        return { uri: 'file:///cache/' + fileName, base64: html, fileName };
      } },
    '../lib/feedback': { feedback: { error: (...args: any[]) => notices.push(args) } },
    '../lib/documentConfirmation': { watchDocumentConfirmation }, './PdfViewer': { PdfViewer: 'PdfViewer' }, './NoticeCard': { NoticeCard: 'NoticeCard' },
  };
  const code = ts.transpileModule(readFileSync(new URL('../../apps/mobile/src/components/DocumentPreviewScreen.tsx', import.meta.url), 'utf8'),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const exports: any = {};
  runInNewContext(code, { exports, Error, require: (name: string) => { assert.ok(name in modules, name); return modules[name]; } });
  const nodes = (node: any): any[] => Array.isArray(node) ? node.flatMap(nodes) : node?.props ? [node, ...nodes(node.props.children)] : [];
  const text = (node: any): string => typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join(' ') : node?.props ? text(node.props.children) : '';
  const render = () => { cursor = 0; layouts.length = 0; effects.length = 0; tree = exports.DocumentPreviewScreen({ loadDocument }); layouts.forEach(fn => fn()); effects.forEach(fn => fn()); };
  render();
  return { auth, sources, generations, shares, notices, listeners, render,
    async flush() { await settle(); render(); await settle(); render(); },
    confirm(value: number) { number = value; listeners.forEach(listener => listener()); }, emit() { listeners.forEach(listener => listener()); },
    viewer: () => nodes(tree).find(node => node.type === 'PdfViewer')?.props.pdf,
    nodes: () => nodes(tree), press(title: string) { const node = nodes(tree).find(node => node.type === 'Pressable' && text(node).trim() === title); assert.ok(node, title); node.props.onPress(); render(); },
    source(fn: typeof sourceGate) { sourceGate = fn; }, generate(fn: typeof generateGate) { generateGate = fn; }, availability(fn: typeof availability) { availability = fn; }, sharing(fn: typeof sharing) { sharing = fn; },
    blur() { active = false; focus?.stop?.(); if (focus) focus.stop = undefined; },
    focus() { active = true; if (focus) focus.stop = focus.fn(); render(); },
    unmount() { active = false; focus?.stop?.(); cleanups.forEach(fn => fn?.()); if (getOfflineGateway() === gateway) setOfflineGateway(null, null); },
  };
}

test('confirmar el número actualiza el mismo PDF/nombre en segundo plano y los eventos ajenos no lo regeneran', async () => {
  const screen = preview(); await screen.flush(); const provisional = screen.viewer();
  assert.ok(provisional.uri.includes('P-LOCAL-1')); screen.emit(); await screen.flush(); assert.equal(screen.generations.length, 1);
  const stage = deferred(); screen.generate(() => stage.promise); screen.confirm(42); await screen.flush();
  assert.equal(screen.viewer(), provisional); assert.equal(screen.generations.length, 2);
  stage.resolve(); await screen.flush(); assert.ok(screen.viewer().uri.endsWith('Cotizacion-David-42.pdf'));
  await screen.press('Compartir'); await screen.flush(); assert.equal(screen.shares[0].uri, screen.viewer().uri);
  screen.emit(); await screen.flush(); assert.equal(screen.generations.length, 2); screen.unmount();
});

test('confirmación durante la generación inicial descarta el PDF provisional tardío', async () => {
  const stage = deferred(); const screen = preview({ generate: call => call.index === 0 ? stage.promise : Promise.resolve() });
  await screen.flush(); screen.confirm(7); await screen.flush(); assert.ok(screen.viewer().uri.endsWith('-7.pdf'));
  stage.resolve(); await screen.flush(); assert.ok(screen.viewer().uri.endsWith('-7.pdf')); assert.equal(screen.generations.length, 2); screen.unmount();
});

test('la confirmación previa a registrar el observador también se detecta sin esperar otro evento', async () => {
  const stage = deferred(); const screen = preview({ source: call => call.index === 0 ? stage.promise : Promise.resolve() });
  screen.confirm(8); stage.resolve(); await screen.flush();
  assert.ok(screen.viewer().uri.endsWith('-8.pdf')); assert.equal(screen.sources.length, 2); screen.unmount();
});

test('si la confirmación llega esperando disponibilidad de compartir, comparte el número definitivo y evita doble pulsación', async () => {
  const screen = preview(); await screen.flush(); const stage = deferred<boolean>(); screen.availability(() => stage.promise);
  screen.press('Compartir'); screen.press('Compartir'); await screen.flush(); screen.confirm(9); await screen.flush();
  assert.equal(screen.generations.length, 1); stage.resolve(true); await screen.flush();
  assert.equal(screen.shares.length, 1); assert.ok(screen.shares[0].uri.endsWith('-9.pdf')); screen.unmount();
});

test('una hoja nativa de compartir abierta conserva su PDF y al cerrarla renueva la vista pendiente', async () => {
  const screen = preview(); await screen.flush(); const stage = deferred(); screen.sharing(() => stage.promise);
  screen.press('Compartir'); await screen.flush(); screen.confirm(10); await screen.flush();
  assert.equal(screen.generations.length, 1); assert.ok(screen.shares[0].uri.includes('P-LOCAL-1'));
  stage.resolve(); await screen.flush(); assert.equal(screen.generations.length, 2); assert.ok(screen.viewer().uri.endsWith('-10.pdf')); screen.unmount();
});

test('volver de segundo plano con una hoja nativa abierta tampoco pierde confirmación durante la nueva generación', async () => {
  const screen = preview(); await screen.flush(); const native = deferred(), stage = deferred(); screen.sharing(() => native.promise);
  screen.press('Compartir'); await screen.flush(); screen.generate(call => call.index === 1 ? stage.promise : Promise.resolve());
  screen.blur(); screen.focus(); await screen.flush(); screen.confirm(14); await screen.flush();
  stage.resolve(); await screen.flush(); assert.ok(screen.viewer().uri.endsWith('-14.pdf'));
  native.resolve(); await screen.flush(); assert.equal(screen.generations.length, 3); assert.ok(screen.viewer().uri.endsWith('-14.pdf')); screen.unmount();
});

test('fallar al regenerar conserva el visor y reintentar compartir renueva antes de enviar el PDF', async () => {
  const screen = preview(); await screen.flush(); const before = screen.viewer();
  screen.generate(async () => { throw Error('Almacenamiento temporal'); }); screen.confirm(11); await screen.flush();
  assert.equal(screen.viewer(), before); assert.equal(screen.notices.length, 1); assert.equal(screen.shares.length, 0);
  assert.equal(screen.nodes().find(node => node.type === 'NoticeCard').props.action, 'Reintentar');
  screen.generate(async () => {}); screen.press('Compartir'); await screen.flush();
  assert.ok(screen.shares[0].uri.endsWith('-11.pdf')); assert.equal(screen.generations.length, 3); screen.unmount();
});

test('blur y sesión sustituida descartan generaciones y errores tardíos sin compartir un documento de la sesión anterior', async () => {
  for (const reason of ['blur', 'token', 'unmount'] as const) {
    const stage = deferred(); const screen = preview({ generate: () => stage.promise }); await screen.flush();
    if (reason === 'blur') screen.blur();
    if (reason === 'token') { screen.auth.token = 'token-two'; screen.render(); }
    if (reason === 'unmount') screen.unmount();
    stage.reject(Error('Fallo tardío')); await screen.flush();
    assert.equal(screen.notices.length, reason === 'token' ? 1 : 0); // La sesión nueva informa solo su propia generación.
    assert.equal(screen.viewer(), undefined); assert.equal(screen.shares.length, 0); screen.unmount();
  }
});

test('cambiar de sesión durante compartir y eventos tardíos de un visor anterior no cruzan documentos', async () => {
  const screen = preview(); await screen.flush(); const staleError = screen.nodes().find(node => node.type === 'PdfViewer').props.onError;
  screen.confirm(15); await screen.flush(); staleError('Error del archivo provisional'); assert.equal(screen.notices.length, 0);
  const available = deferred<boolean>(); screen.availability(() => available.promise); screen.press('Compartir'); await screen.flush();
  screen.auth.token = 'token-two'; screen.render(); await screen.flush(); available.resolve(true); await screen.flush();
  assert.equal(screen.shares.length, 0); screen.blur(); screen.nodes().find(node => node.type === 'PdfViewer').props.onError('Error tras salir');
  assert.equal(screen.notices.length, 0); screen.unmount();
});
