// Match the Zod v3 format used by the Lumis client endpoint.
const clientEmailFormat = /^(?!\.)(?!.*\.\.)([A-Z0-9_'+\-.]*)[A-Z0-9_+-]@([A-Z0-9][A-Z0-9-]*\.)+[A-Z]{2,}$/i;
const maxClientEmailLength = 190;

export function parseClientEmail(input: string): { ok: true; value: string | null } | { ok: false; message: string } {
  const value = input.trim();
  if (!value) return { ok: true, value: null };
  if (value.length > maxClientEmailLength) {
    return { ok: false, message: 'El correo admite hasta 190 caracteres. También puedes dejarlo vacío.' };
  }
  if (!clientEmailFormat.test(value)) {
    return { ok: false, message: 'Escribe un correo válido, como nombre@dominio.com, o déjalo vacío.' };
  }
  return { ok: true, value };
}
