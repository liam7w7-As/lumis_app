export function mediaPath(url: string | null) {
  if (!url) return null;
  if (/^\/uploads\/[\w/-]+\.[\w]+$/.test(url)) return url;
  try {
    const value = new URL(url);
    return value.protocol === "https:" &&
      value.hostname === "lumis.novaledbolivia.com" &&
      /^\/uploads\/[\w/-]+\.[\w]+$/.test(value.pathname)
      ? value.pathname
      : null;
  } catch {
    return null;
  }
}
