import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { chooseSpanishLocale, speechChunks, spokenNumber } from '../../apps/recepcion/src/lib/spanishVoice';

const tick = () => new Promise<void>(resolve => setImmediate(resolve));
function harness(nativeAvailable = true) {
  const hooks: any[] = [];
  let cursor = 0, effects: (() => void)[] = [], pathname = '/producto-formulario';
  let permission = Promise.resolve({ granted: true });
  let appState: ((state: string) => void) | undefined;
  const listeners = new Map<string, (event: any) => void>();
  const starts: Record<string, any>[] = [], results: string[] = [], spoken: Record<string, any>[] = [];
  const preferences: { scope: string; value: boolean }[] = [];
  let aborts = 0;
  const service = {
    isRecognitionAvailable: () => true, supportsOnDeviceRecognition: () => true,
    getSupportedLocales: async () => ({ locales: ['es-ES', 'es-BO'], installedLocales: ['es-ES'] }),
    getStateAsync: async () => 'inactive', requestPermissionsAsync: () => permission,
    abort() { aborts++; }, stop() {}, start(options: Record<string, any>) { starts.push(options); },
    addListener(name: string, callback: (event: any) => void) { listeners.set(name, callback); return { remove: () => listeners.delete(name) }; },
  };
  const react = {
    createContext: () => ({ Provider: 'VoiceProvider' }), useContext: () => undefined,
    useState(initial: unknown) {
      const index = cursor++;
      if (!(index in hooks)) hooks[index] = typeof initial === 'function' ? (initial as () => unknown)() : initial;
      return [hooks[index], (next: unknown) => { hooks[index] = typeof next === 'function' ? (next as (old: unknown) => unknown)(hooks[index]) : next; }];
    },
    useRef(initial: unknown) { const index = cursor++; if (!(index in hooks)) hooks[index] = { current: initial }; return hooks[index]; },
    useCallback(value: unknown, deps: unknown[]) {
      const index = cursor++, previous = hooks[index];
      if (!previous || deps.some((dep, i) => dep !== previous.deps[i])) hooks[index] = { value, deps };
      return hooks[index].value;
    },
    useEffect(callback: () => void | (() => void), deps: unknown[]) {
      const index = cursor++, previous = hooks[index];
      if (!previous || deps.some((dep, i) => dep !== previous.deps[i])) effects.push(() => {
        previous?.cleanup?.(); hooks[index] = { deps, cleanup: callback() };
      });
    },
  };
  const modules: Record<string, unknown> = {
    react, 'react/jsx-runtime': { jsx: (type: unknown, props: unknown) => ({ type, props }) },
    'react-native': { AppState: { addEventListener(_event: string, callback: typeof appState) { appState = callback; return { remove() {} }; } } },
    expo: { requireOptionalNativeModule: () => nativeAvailable ? service : null },
    'expo-router': { usePathname: () => pathname },
    'expo-speech': { maxSpeechInputLength: 3000, stop: async () => {},
      getAvailableVoicesAsync: async () => [{ identifier: 'spanish', language: 'es-BO' }],
      speak(text: string, options: Record<string, any>) { spoken.push({ text, ...options }); } },
    '../lib/api': { RECEPTION_API_URL: 'http://localhost/test' },
    '../lib/spanishVoice': { chooseSpanishLocale, speechChunks, spokenNumber },
    '../lib/voicePreference': { loadVoicePreference: async () => true, saveVoicePreference: async (scope: string, value: boolean) => { preferences.push({ scope, value }); } },
    './ReceptionSessionProvider': { useReceptionSession: () => ({ online: true, snapshot: { user: { businessId: 11, id: 22 } } }) },
  };
  const source = readFileSync(new URL('../../apps/recepcion/src/context/ReceptionVoiceProvider.tsx', import.meta.url), 'utf8');
  const output = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports: any = {};
  runInNewContext(output, { exports, setTimeout, require(name: string) { assert.ok(name in modules, name); return modules[name]; } });
  let value: any;
  const render = () => {
    cursor = 0; effects = [];
    const element = exports.ReceptionVoiceProvider({ children: 'app' });
    value = element.type(element.props).props.value;
    effects.forEach(effect => effect());
    return value;
  };
  const dictate = (id = 'price') => value.dictate({ id, numeric: true, onResult: (text: string) => results.push(text) });
  return { render, dictate, starts, results, spoken, preferences, get aborts() { return aborts; },
    emit: (name: string, event: unknown = {}) => listeners.get(name)?.(event),
    setPermission: (next: typeof permission) => { permission = next; },
    navigate: () => { pathname = '/catalogo'; render(); },
    background: () => appState?.('background'), inactive: () => appState?.('inactive'),
    unmount: () => hooks.forEach(hook => hook?.cleanup?.()),
  };
}

test('Expo Go conserva lectura y ajustes de voz sin intentar cargar un módulo de dictado ausente', async () => {
  const app = harness(false);
  app.render(); await tick();
  const voice = app.render();
  assert.equal(voice.enabled, true);
  assert.equal(voice.canRead, true);
  assert.equal(voice.canDictate, false);
  await app.dictate(); assert.equal(app.starts.length, 0);
  await voice.read('screen', 'Ficha técnica de prueba.');
  assert.equal(app.spoken[0].language, 'es-BO');
  app.unmount();
});

test('el dictado solo rellena el campo activo y descarta resultados tardíos después de navegar o cancelar', async () => {
  const app = harness();
  app.render(); await tick(); app.render();
  await app.dictate();
  assert.equal(app.starts[0].lang, 'es-ES');
  assert.equal(app.starts[0].requiresOnDeviceRecognition, true);
  app.emit('result', { isFinal: false, results: [{ transcript: '999' }] });
  assert.deepEqual(app.results, []);
  app.emit('result', { isFinal: true, results: [{ transcript: 'veinte con cincuenta' }] });
  assert.deepEqual(app.results, ['20.50']);
  await app.dictate();
  app.navigate();
  app.emit('result', { isFinal: true, results: [{ transcript: '900' }] });
  assert.deepEqual(app.results, ['20.50']);
  assert.ok(app.aborts > 0);
  app.unmount();
});

test('salir mientras se autoriza el micrófono impide iniciar una grabación; las preferencias se guardan por usuario', async () => {
  const app = harness();
  app.render(); await tick(); let voice = app.render();
  let permit!: (result: { granted: boolean }) => void;
  app.setPermission(new Promise(resolve => { permit = resolve; }));
  const pending = app.dictate(); await tick();
  app.background(); permit({ granted: true }); await pending;
  assert.equal(app.starts.length, 0);
  voice = app.render();
  await voice.setEnabled(false);
  assert.deepEqual(JSON.parse(app.preferences[0].scope), ['http://localhost/test', 11, 22]);
  assert.equal(app.preferences[0].value, false);
  assert.equal(app.render().enabled, false);
  app.unmount();
});

test('el diálogo del sistema al autorizar el micrófono no cancela el primer dictado', async () => {
  const app = harness();
  app.render(); await tick(); app.render();
  let permit!: (result: { granted: boolean }) => void;
  app.setPermission(new Promise(resolve => { permit = resolve; }));
  const pending = app.dictate(); await tick();
  app.inactive(); permit({ granted: true }); await pending;
  assert.equal(app.starts.length, 1);
  app.unmount();
});
