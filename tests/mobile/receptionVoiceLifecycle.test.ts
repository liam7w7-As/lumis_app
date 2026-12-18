import assert from 'node:assert/strict';
import test from 'node:test';
import { createVoiceDictation, type NativeVoice, type VoiceState, type VoiceTranscribe } from '../../apps/recepcion/src/lib/voiceDictation';

const tick = () => new Promise<void>(resolve => setImmediate(resolve));
function harness({ native = true, online = true, transcribe }: { native?: boolean; online?: boolean; transcribe?: VoiceTranscribe } = {}) {
  const listeners = new Map<string, (event: any) => void>();
  const starts: any[] = [], results: string[] = [], states: VoiceState[] = [];
  let permission = Promise.resolve({ granted: true }), preparation = Promise.resolve();
  let captures = 0, stops = 0, discarded = 0, aborts = 0;
  const service: NativeVoice = {
    isRecognitionAvailable: () => true, supportsOnDeviceRecognition: () => true,
    getSupportedLocales: async () => ({ locales: ['es-BO'], installedLocales: ['es-ES'] }),
    getStateAsync: async () => 'inactive', requestPermissionsAsync: () => permission,
    abort() { aborts++; }, stop() {}, start(options) { starts.push(options); },
    addListener(name, callback) { listeners.set(name, callback); return { remove: () => { if (listeners.get(name) === callback) listeners.delete(name); } }; },
  };
  const voice = createVoiceDictation({ native: native ? service : null, online: () => online, transcribe,
    changed: state => states.push(state), capture: { permission: () => permission, prepare: () => preparation,
      start() { captures++; }, stop: async () => { stops++; },
      consume: async () => ({ base64: 'recorded-audio', format: 'm4a' }), discard: async () => { discarded++; } } });
  return { voice, service, starts, results, states, emit: (name: string, event = {}) => listeners.get(name)?.(event),
    dictate: (id = 'price', numeric = true) => voice.dictate({ id, numeric, onResult: text => results.push(text) }),
    setPermission: (next: typeof permission) => { permission = next; }, setPreparation: (next: typeof preparation) => { preparation = next; },
    get captures() { return captures; }, get stops() { return stops; }, get discarded() { return discarded; }, get aborts() { return aborts; } };
}

test('el dictado nativo usa español local sin conexión, rellena solo el campo activo y conserva decimales', async t => {
  const app = harness({ online: false }); t.after(() => app.voice.dispose());
  await tick(); await app.dictate();
  assert.equal(app.starts[0].lang, 'es-ES'); assert.equal(app.starts[0].requiresOnDeviceRecognition, true);
  app.emit('result', { isFinal: false, results: [{ transcript: 'veinte con cincuenta' }] });
  assert.deepEqual(app.results, []);
  app.emit('result', { isFinal: true, results: [{ transcript: 'veinte con cincuenta' }] });
  assert.deepEqual(app.results, ['20.50']); assert.equal(app.states.at(-1)?.listening, null);
  await app.dictate(); app.voice.cancel();
  app.emit('result', { isFinal: true, results: [{ transcript: '999' }] });
  assert.deepEqual(app.results, ['20.50']); assert.ok(app.aborts > 0);
});

test('Expo Go o un emulador sin reconocedor graba, transcribe y deja revisar el texto antes de enviar', async t => {
  const requests: unknown[][] = [];
  const app = harness({ native: false, transcribe: async (...args) => { requests.push(args); return 'Busca todos los focos'; } });
  t.after(() => app.voice.dispose());
  assert.equal(app.voice.available(), true);
  await app.dictate('chat', false);
  assert.equal(app.captures, 1); assert.equal(requests.length, 0); assert.deepEqual(app.results, []);
  await app.dictate('chat', false);
  assert.equal(requests.length, 1); assert.deepEqual(requests[0].slice(0, 2), ['recorded-audio', 'm4a']);
  assert.deepEqual(app.results, ['Busca todos los focos']); assert.ok(app.discarded > 0);
});

test('cancelar una transcripción descarta su resultado tardío sin escribir en otro campo o chat', async t => {
  let resolve!: (text: string) => void;
  let pendingSignal: AbortSignal | undefined;
  const app = harness({ native: false, transcribe: async (_base64, _format, signal) => {
    pendingSignal = signal; return new Promise(done => { resolve = done; });
  } }); t.after(() => app.voice.dispose());
  await app.dictate('chat', false);
  const pending = app.voice.finish(); await tick();
  assert.equal(app.states.at(-1)?.processing, true);
  app.voice.cancel(); assert.equal(pendingSignal?.aborted, true);
  resolve('Este texto no debe aparecer'); await pending;
  assert.deepEqual(app.results, []);
});

test('salir mientras se autoriza el micrófono impide grabar y no cancela por el diálogo de permiso', async t => {
  let permit!: (value: { granted: boolean }) => void;
  const app = harness({ native: false, transcribe: async () => 'texto' }); t.after(() => app.voice.dispose());
  app.setPermission(new Promise(resolve => { permit = resolve; }));
  const pending = app.dictate('chat', false); await tick();
  assert.equal(app.states.at(-1)?.preparing,true,'La interfaz muestra que está activando el micrófono mientras espera permiso.');
  assert.equal(app.voice.isRequestingPermission(), true);
  app.voice.cancel(); permit({ granted: true }); await pending;
  assert.equal(app.captures, 0);
  assert.equal(app.states.at(-1)?.preparing,false);
});

test('una preparación cancelada termina su limpieza antes de que otro campo abra el micrófono', async t => {
  let prepare!: () => void;
  const app = harness({ native: false, transcribe: async () => 'texto' }); t.after(() => app.voice.dispose());
  app.setPreparation(new Promise(resolve => { prepare = resolve; }));
  const first = app.dictate('first', false); await tick();
  assert.equal(app.states.at(-1)?.preparing,true);
  app.voice.cancel();
  const second = app.dictate('second', false); await tick();
  assert.equal(app.captures, 0);
  prepare(); await first; await second;
  assert.equal(app.captures, 1); assert.ok(app.stops >= 1); assert.ok(app.discarded >= 1);
  assert.equal(app.states.at(-1)?.listening, 'second');
  assert.equal(app.states.at(-1)?.preparing,false);
});

test('el chat y Recepción comparten la exclusión del micrófono y nunca ejecutan dos dictados', async t => {
  const first = harness(), second = harness();
  t.after(() => { first.voice.dispose(); second.voice.dispose(); });
  await tick(); await first.dictate('reception'); await second.dictate('chat', false);
  first.emit('result', { isFinal: true, results: [{ transcript: '999' }] });
  second.emit('result', { isFinal: true, results: [{ transcript: 'Busca productos' }] });
  assert.deepEqual(first.results, []); assert.deepEqual(second.results, ['Busca productos']);
});

test('sin internet y sin español local se muestra un aviso sin abrir una grabación inútil', async t => {
  const app = harness({ native: false, online: false, transcribe: async () => 'texto' }); t.after(() => app.voice.dispose());
  assert.equal(app.voice.available(), false);
  await app.dictate('chat', false);
  assert.equal(app.captures, 0); assert.match(app.states.at(-1)?.message ?? '', /necesita internet/);
});
