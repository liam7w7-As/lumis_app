import { useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import type { AssistantRequest } from '../../lib/assistant';
import { createVoiceCapture } from '../../lib/voiceCapture';

export function useVoice(request: AssistantRequest, onText: (text: string) => void, onError: (error: unknown) => void,
  source: 'assistant' | 'reception' = 'assistant') {
  const capture = useMemo(() => createVoiceCapture({
    transcribe: (base64, format, signal) => request<{ text: string }>('/api/voice/transcribe', {
      method: 'POST', signal, timeoutMs: 55000, body: { source, format, base64 },
    }).then(reply => reply.data.text),
    onText() {}, onError() {},
  }), [request, source]);
  useLayoutEffect(() => { capture.setCallbacks(onText, onError); }, [capture, onText, onError]);
  const stage = useSyncExternalStore(capture.subscribe, capture.getSnapshot, capture.getSnapshot);
  useEffect(() => {
    const hide = () => { if (document.hidden) capture.cancel(); };
    document.addEventListener('visibilitychange', hide);
    return () => { document.removeEventListener('visibilitychange', hide); capture.cancel(); };
  }, [capture]);
  return { supported: capture.supported(), stage, start: capture.start, stop: capture.stop, cancel: capture.cancel };
}
