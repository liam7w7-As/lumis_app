import { contrastText, forBackground } from '../../../mobile/src/lib/brandColors';

const key = 'lumis.web.login-color';
export function rememberLoginColor(value: string | null) {
  if (typeof window === 'undefined') return;
  try {
    if (value && /^#[0-9a-f]{6}$/i.test(value)) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch { /* The normal theme still works when the browser cannot save preferences. */ }
}
export function loginColors() {
  let color = '#5b3df5';
  try {
    const stored = typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
    if (stored && /^#[0-9a-f]{6}$/i.test(stored)) color = forBackground(stored);
  } catch { /* A first visit uses Lumis' default color. */ }
  return { '--primary': color, '--on-primary': contrastText(color), '--tint': color + '15' };
}
