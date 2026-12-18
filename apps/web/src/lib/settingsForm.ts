import { createInlineAutosave, type InlineSaveState } from '../../../mobile/src/lib/inlineAutosave';
import type { Business } from './models';
export const infoFields = [
  { key: 'nombre', label: 'Nombre de la empresa', max: 150 }, { key: 'email', label: 'Correo', max: 254 },
  { key: 'telefono', label: 'Número de contacto', max: 40 }, { key: 'nit', label: 'NIT', max: 30 },
  { key: 'moneda', label: 'Tipo de moneda', max: 10 }, { key: 'redes_sociales', label: 'Usuario en redes sociales', max: 150 },
  { key: 'website', label: 'Página Web', max: 150 }, { key: 'direccion', label: 'Dirección', max: 255 }, { key: 'ciudad', label: 'Ciudad', max: 150 },
] as const;
export type SettingKey = typeof infoFields[number]['key'] | 'color_primario';
const keys = [...infoFields.map(field => field.key), 'color_primario'] as SettingKey[];
export const businessFields = (business: Business) => Object.fromEntries(keys.map(key => [key, business[key] ?? ''])) as Record<SettingKey, string>;
export function createSettingsForm(initial: Record<SettingKey, string>) {
  let snapshot: { values: Record<SettingKey, string>; states: Partial<Record<SettingKey, InlineSaveState>> } = { values: initial, states: {} };
  const listeners = new Set<() => void>();
  let writer: (key: SettingKey, value: string | null) => Promise<string> = async () => { throw Error('Espera a que se cargue la configuración.'); };
  const saver = createInlineAutosave<SettingKey>({ initial,
    normalize(key, raw) {
      const value = raw.trim();
      if (['nombre', 'moneda'].includes(key) && !value) throw Error(key === 'nombre' ? 'Escribe el nombre de la empresa.' : 'Escribe la moneda de tu empresa.');
      if (key === 'color_primario' && !/^#[0-9a-fA-F]{6}$/.test(value)) throw Error('Escribe un color con seis dígitos, por ejemplo #5842F4.');
      return value || null;
    },
    write: (key, value) => writer(key, value),
    onChange: (values, states) => { snapshot = { values, states }; listeners.forEach(listener => listener()); }, onError() {},
  });
  return { ...saver, getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    setWriter(next: typeof writer) { writer = next; },
  };
}
