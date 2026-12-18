export function browserCapabilities() {
  const browser = typeof window !== 'undefined';
  const secure = browser && window.isSecureContext;
  const recorder = secure && typeof navigator.mediaDevices?.getUserMedia === 'function' && typeof MediaRecorder !== 'undefined';
  return {
    files: browser && typeof File !== 'undefined' && typeof Blob !== 'undefined',
    indexedDb: browser && typeof indexedDB !== 'undefined',
    voice: !!recorder,
    camera: !!(secure && typeof navigator.mediaDevices?.getUserMedia === 'function'),
  };
}
