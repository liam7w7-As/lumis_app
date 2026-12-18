import type { VoiceTarget } from './voiceDictation';

export type VoiceField = VoiceTarget & { label: string };
export type VoiceFocusState = { target: { id: string; label: string } | null; surface: string | null };

/** A screen/dialog owns one microphone. Never reuse an input behind a modal. */
export function createVoiceFocus(changed: (state: VoiceFocusState) => void, cancel: () => void = () => {}) {
  const fields = new Map<string, () => VoiceField | null>();
  const surfaces: string[] = [];
  let selected: string | null = null;
  const publish = () => {
    const target = selected ? fields.get(selected)?.() : null;
    changed({ target: target ? { id: target.id, label: target.label } : null, surface: surfaces.at(-1) ?? null });
  };
  const clear = () => { cancel(); selected = null; publish(); };
  const registerTarget = (id: string, read: () => VoiceField | null) => {
    fields.set(id, read);
    return () => { if (fields.get(id) !== read) return; fields.delete(id); if (selected === id) clear(); };
  };
  const registerSurface = (id: string) => {
    surfaces.push(id); clear();
    return () => {
      const top = surfaces.at(-1) === id, index = surfaces.lastIndexOf(id);
      if (index < 0) return;
      surfaces.splice(index, 1);
      if (top) clear();
    };
  };
  const selectTarget = (id: string) => {
    if (!surfaces.length || !fields.get(id)?.()) return;
    if (selected !== id) { cancel(); selected = id; publish(); }
  };
  const getTarget = () => selected ? fields.get(selected)?.() ?? null : null;
  const setCancel = (next: () => void) => { cancel = next; };
  return { registerTarget, registerSurface, selectTarget, getTarget, clear, setCancel };
}
