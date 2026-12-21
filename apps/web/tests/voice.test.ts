import test from 'node:test';
import assert from 'node:assert/strict';
import { createVoiceCapture, type VoicePlatform } from '../src/lib/voiceCapture';
import { spokenNumber } from '../../recepcion/src/lib/spanishVoice';

function microphone() {
  let stopped = false;
  const stream = { getTracks: () => [{ stop() { stopped = true; } }] } as unknown as MediaStream;
  const recorder = {
    state: 'inactive', ondataavailable: null as null | ((e: { data: Blob }) => void), onstop: null as null | (() => void),
    start() { this.state = 'recording'; },
    stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['test-audio']) }); this.onstop?.(); },
  };
  const platform: VoicePlatform = { supported: () => true, format: () => 'audio/webm', getStream: async () => stream, recorder: () => recorder as unknown as MediaRecorder };
  return { platform, stream, stopped: () => stopped };
}
test('muestra grabación y transcripción, entrega el texto y libera el micrófono', async () => {
  const mic = microphone(), stages: string[] = [], texts: string[] = [];
  const capture = createVoiceCapture({ transcribe: async (bytes, format) => { assert.equal(atob(bytes), 'test-audio'); assert.equal(format, 'webm'); return 'veinticinco coma cinco'; }, onText: text => texts.push(text), onError: assert.fail }, mic.platform);
  capture.subscribe(() => stages.push(capture.getSnapshot()));
  await capture.start(); capture.stop();
  await new Promise(done => setTimeout(done, 10));
  assert.deepEqual(stages, ['opening', 'listening', 'processing', 'idle']);
  assert.equal(spokenNumber(texts[0]), '25.5'); assert.equal(mic.stopped(), true);
});
test('cancelar mientras se concede permiso impide iniciar la grabación y libera el audio', async () => {
  const mic = microphone(); let resolve!: (stream: MediaStream) => void;
  mic.platform.getStream = () => new Promise(done => { resolve = done; });
  const capture = createVoiceCapture({ transcribe: async () => { assert.fail('no request'); }, onText: assert.fail, onError: assert.fail }, mic.platform);
  const pending = capture.start(); capture.cancel(); resolve(mic.stream); await pending;
  assert.equal(capture.getSnapshot(), 'idle'); assert.equal(mic.stopped(), true);
});
test('cancelar justo al terminar de grabar evita enviar audio al servidor', async () => {
  let requests = 0;
  const capture = createVoiceCapture({ transcribe: async () => { requests++; return 'texto'; }, onText: assert.fail, onError: assert.fail }, microphone().platform);
  await capture.start(); capture.stop(); capture.cancel();
  await new Promise(done => setTimeout(done, 5));
  assert.equal(requests, 0); assert.equal(capture.getSnapshot(), 'idle');
});
test('chat y Recepción comparten un solo micrófono y una transcripción cancelada no rellena otro campo', async () => {
  let resolve!: (text: string) => void;
  const mic = microphone();
  const first = createVoiceCapture({ transcribe: () => new Promise(done => { resolve = done; }), onText: assert.fail, onError: assert.fail }, mic.platform);
  await first.start(); first.stop(); await new Promise(done => setTimeout(done, 5));
  const second = createVoiceCapture({ transcribe: async () => '', onText: assert.fail, onError: assert.fail }, microphone().platform);
  await second.start(); assert.equal(first.getSnapshot(), 'idle');
  resolve('resultado anterior'); await new Promise(done => setTimeout(done, 5));
  assert.equal(second.getSnapshot(), 'listening'); second.cancel();
});
test('denegar el micrófono deja un error comprensible y permite reintentar', async () => {
  const mic = microphone(), errors: unknown[] = [];
  mic.platform.getStream = async () => { throw new DOMException('denied', 'NotAllowedError'); };
  const capture = createVoiceCapture({ transcribe: async () => '', onText: assert.fail, onError: error => errors.push(error) }, mic.platform);
  await capture.start(); assert.equal(capture.getSnapshot(), 'idle'); assert.match(String(errors[0]), /permiso/);
});
