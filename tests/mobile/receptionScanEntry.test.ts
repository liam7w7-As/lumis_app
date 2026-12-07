import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type { ReceptionSheet } from '../../apps/recepcion/src/lib/catalogSheet';

type Element = { type: string; props: Record<string, any> };
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const sheet: ReceptionSheet = { name: 'Plafón', subtitle: null, description: null, category: null,
  finishes: [], sizes: [], tones: [], unitCost: null, salePrice: null, quantity: null, supplier: null };

function harness(online = true, host: { readOnly?: boolean; allows?: (action?: string) => boolean; readSheet?: (photo: string, id: string, signal: AbortSignal) => Promise<ReceptionSheet> } = {}) {
  const hooks: any[] = [];
  let cursor = 0, focused = true, focusCleanup: (() => void) | undefined, id = 0, picks = 0;
  let runFocus: (() => void) | undefined;
  const calls: { photo: string; id: string; signal: AbortSignal; reply: ReturnType<typeof deferred<ReceptionSheet>> }[] = [];
  const applied: { sheet: ReceptionSheet; photo: string }[] = [], manualPhotos: (string | undefined)[] = [];
  const jsx = (type: string, props: Record<string, unknown>) => ({ type, props });
  const modules: Record<string, unknown> = {
    react: {
      useState(initial: unknown) {
        const index = cursor++;
        if (!(index in hooks)) hooks[index] = initial;
        return [hooks[index], (next: unknown) => { hooks[index] = next; }];
      },
      useRef(initial: unknown) { const index = cursor++; if (!(index in hooks)) hooks[index] = { current: initial }; return hooks[index]; },
      useCallback(value: unknown) { return value; },
      useEffect() {},
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    'expo-router': { useFocusEffect(callback: () => (() => void)) { if (!runFocus) { runFocus = () => { focusCleanup = callback(); }; runFocus(); } } },
    'react-native': { Image: 'Image', StyleSheet: { create: (value: unknown) => value } },
    '../lib/catalogId': { createCatalogId: () => 'scan-' + (++id) },
    './catalogUi': { Card: 'Card', ProductPhotoBox: 'Photo' },
    './ReceptionHost': { useReceptionHost: () => ({ allows: () => true, ...host }) },
    './ReceptionScreens': { Button: 'Button', Notice: 'Notice', Page: 'Page', Title: 'Title',
      describeError: (error: Error, fallback: string) => error?.message || fallback },
  };
  const source = readFileSync(new URL('../../apps/recepcion/src/ui/ProductScanEntry.tsx', import.meta.url), 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports: any = {};
  runInNewContext(output, { exports, AbortController, require(name: string) { assert.ok(name in modules, name); return modules[name]; } });
  let tree: Element;
  const render = () => {
    cursor = 0;
    tree = exports.ProductScanEntry({ scale: 1, online, onPickPhoto: async () => { picks++; return 'test-photo'; },
      onReadSheet(photo: string, scanId: string, signal: AbortSignal) {
        const reply = deferred<ReceptionSheet>(); calls.push({ photo, id: scanId, signal, reply }); return reply.promise;
      }, onRead(result: ReceptionSheet, photo: string) { applied.push({ sheet: result, photo }); },
      onManual(photo?: string) { manualPhotos.push(photo); focused = false; focusCleanup?.(); },
      onBack() { focused = false; focusCleanup?.(); },
    });
  };
  function nodes(value: unknown): Element[] {
    if (Array.isArray(value)) return value.flatMap(nodes);
    if (!value || typeof value !== 'object' || !('props' in value)) return [];
    const element = value as Element; return [element, ...nodes(element.props.children)];
  }
  const button = (label: string) => {
    const found = nodes(tree).find(node => node.type === 'Button' && node.props.label === label);
    assert.ok(found, label); return found;
  };
  return { render, calls, applied, manualPhotos, button,
    get picks() { return picks; },
    messages: () => nodes(tree).filter(node => node.type === 'Notice').map(node => node.props.message),
    blur: () => { focused = false; focusCleanup?.(); },
    focus: () => { if (!focused) { focused = true; runFocus?.(); } },
  };
}

test('el fallo de lectura conserva la foto para continuar a mano y reintenta con el mismo identificador', async () => {
  const app = harness(); app.render();
  app.button('Escanear ficha de la galería').props.onPress(); await tick(); app.render();
  assert.equal(app.button('Escanear ficha con la cámara').props.disabled, true);
  app.calls[0].reply.reject(new Error('No se pudo leer la ficha.')); await tick(); app.render();
  assert.ok(app.messages().includes('No se pudo leer la ficha.'));
  app.button('Reintentar lectura').props.onPress(); await tick();
  assert.equal(app.picks, 1);
  assert.equal(app.calls[0].id, app.calls[1].id);
  app.calls[1].reply.resolve(sheet); await tick();
  assert.equal(app.applied[0].photo, 'test-photo');
  assert.equal(app.applied[0].sheet, sheet);
});

test('continuar a mano cancela una lectura pendiente y nunca pierde la foto ni aplica un resultado tardío', async () => {
  const app = harness(); app.render();
  app.button('Escanear ficha de la galería').props.onPress(); await tick();
  // El botón puede ejecutarse antes del siguiente render de la foto elegida.
  app.button('Escribir a mano').props.onPress();
  assert.equal(app.calls[0].signal.aborted, true);
  assert.deepEqual(app.manualPhotos, ['test-photo']);
  app.calls[0].reply.resolve(sheet); await tick();
  assert.deepEqual(app.applied, []);
});

test('sin internet se ofrece entrada manual; salir durante la lectura impide que cambie el formulario', async () => {
  const offline = harness(false); offline.render();
  assert.equal(offline.button('Escanear ficha de la galería').props.disabled, true);
  offline.button('Escanear ficha de la galería').props.onPress(); await tick();
  assert.equal(offline.calls.length, 0);
  offline.button('Escribir a mano').props.onPress();
  assert.deepEqual(offline.manualPhotos, [undefined]);
  const app = harness(); app.render();
  app.button('Escanear ficha con la cámara').props.onPress(); await tick();
  app.blur(); app.calls[0].reply.resolve(sheet); await tick();
  assert.equal(app.calls[0].signal.aborted, true);
  assert.deepEqual(app.applied, []);
});

test('volver tras interrumpir la lectura permite reintentar sin que la respuesta anterior desbloquee otra solicitud', async () => {
  const app = harness(); app.render();
  app.button('Escanear ficha con la cámara').props.onPress(); await tick();
  app.blur(); app.focus(); app.render();
  assert.equal(app.button('Escanear ficha con la cámara').props.disabled, false);
  app.button('Reintentar lectura').props.onPress(); await tick(); app.render();
  assert.equal(app.calls.length, 2);
  app.calls[0].reply.resolve(sheet); await tick(); app.render();
  assert.equal(app.button('Escanear ficha con la cámara').props.disabled, true);
  assert.deepEqual(app.applied, []);
  app.calls[1].reply.resolve(sheet); await tick();
  assert.equal(app.applied.length, 1);
});

test('el acceso de consulta no inicia lecturas y conserva la entrada manual', async () => {
  const app = harness(true, { allows: () => false }); app.render();
  assert.equal(app.button('Escanear ficha de la galería').props.disabled, true);
  app.button('Escanear ficha de la galería').props.onPress(); await tick();
  assert.equal(app.picks, 0);
  assert.equal(app.calls.length, 0);
  app.button('Escribir a mano').props.onPress();
  assert.deepEqual(app.manualPhotos, [undefined]);
});

test('Recepción integrada usa el lector del host con el mismo identificador y señal de cancelación', async () => {
  const calls: { photo: string; id: string; signal: AbortSignal }[] = [];
  const app = harness(true, { readSheet: async (photo, id, signal) => {
    calls.push({ photo, id, signal }); return sheet;
  } }); app.render();
  app.button('Escanear ficha de la galería').props.onPress(); await tick();
  assert.equal(app.calls.length, 0, 'Nunca se llama al lector de la APK independiente.');
  assert.equal(calls[0].photo, 'test-photo');
  assert.equal(calls[0].id, 'scan-1');
  assert.equal(calls[0].signal.aborted, false);
  assert.equal(app.applied.length, 1);
});

test('agotado el cupo, solo puede recuperarse la misma lectura ya intentada; no se selecciona otra foto', async () => {
  let scanAllowed = true;
  const app = harness(true, { allows: action => action !== 'scan' || scanAllowed }); app.render();
  app.button('Escanear ficha de la galería').props.onPress(); await tick();
  app.calls[0].reply.reject(new Error('La confirmación tardó demasiado.')); await tick();
  scanAllowed = false; app.render();
  assert.equal(app.button('Escanear ficha de la galería').props.disabled, true);
  assert.equal(app.button('Reintentar lectura').props.disabled, false);
  app.button('Reintentar lectura').props.onPress(); await tick();
  assert.equal(app.calls[1].id, app.calls[0].id);
  assert.equal(app.picks, 1);
  app.calls[1].reply.resolve(sheet); await tick();
  assert.equal(app.applied.length, 1);
});

test('el cambio a consulta bloquea también recuperar lecturas pendientes', async () => {
  let writable = true;
  const host = { readOnly: false, allows: () => writable };
  const app = harness(true, host); app.render();
  app.button('Escanear ficha de la galería').props.onPress(); await tick();
  app.calls[0].reply.reject(new Error('No se recibió la confirmación.')); await tick();
  writable = false; host.readOnly = true; app.render();
  assert.equal(app.button('Reintentar lectura').props.disabled, true);
  app.button('Reintentar lectura').props.onPress(); await tick();
  assert.equal(app.calls.length, 1);
});
