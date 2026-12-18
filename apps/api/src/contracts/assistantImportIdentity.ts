/** Full draft identity participates in this non-secret, deterministic 128-bit hash. */
export function importRowId(id: string, page: number, row: number) {
  if (
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) ||
    !Number.isInteger(page) ||
    page < 1 ||
    page > 20000 ||
    !Number.isInteger(row) ||
    row < 1 ||
    row > 65535
  )
    throw new Error("La identidad de la página no es válida.");
  const input = id.toLowerCase() + ":" + page + ":" + row;
  let a = 1779033703,
    b = 3144134277,
    c = 1013904242,
    d = 2773480762;
  for (let index = 0; index < input.length; index++) {
    const value = input.charCodeAt(index);
    a = b ^ Math.imul(a ^ value, 597399067);
    b = c ^ Math.imul(b ^ value, 2869860233);
    c = d ^ Math.imul(c ^ value, 951274213);
    d = a ^ Math.imul(d ^ value, 2716044179);
  }
  a = Math.imul(c ^ (a >>> 18), 597399067);
  b = Math.imul(d ^ (b >>> 22), 2869860233);
  c = Math.imul(a ^ (c >>> 17), 951274213);
  d = Math.imul(b ^ (d >>> 19), 2716044179);
  const hex = [a ^ b ^ c ^ d, b ^ a, c ^ a, d ^ a]
    .map((value) => (value >>> 0).toString(16).padStart(8, "0"))
    .join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    "4" + hex.slice(13, 16),
    "a" + hex.slice(17, 20),
    hex.slice(20),
  ].join("-");
}
