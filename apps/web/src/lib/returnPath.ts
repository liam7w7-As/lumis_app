export function safeReturnPath(value: unknown): string {
  if (typeof value !== "string") return "/dashboard";
  if (
    [
      "/dashboard",
      "/settings",
      "/license",
      "/quotes",
      "/pos",
      "/recepcion",
      "/mi-catalogo",
    ].includes(value)
  )
    return value;
  if (/^\/(quotes|pos)\/(new|[1-9]\d*(\/preview)?)$/.test(value)) return value;
  if (/^\/pos\/[1-9]\d*\/preview\?type=delivery$/.test(value)) return value;
  if (/^\/pos\/[1-9]\d*\?tab=delivery$/.test(value)) return value;
  if (value === "/recepcion/productos" || /^\/recepcion\/producto\/[0-9a-f-]{36}$/i.test(value)) return value;
  return "/dashboard";
}
