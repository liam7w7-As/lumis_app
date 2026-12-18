const TOKEN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
function sessionCookies(origin) {
  const secure = new URL(origin).protocol === 'https:';
  const name = secure ? '__Host-lumis-web' : 'lumis_web_local_' + (new URL(origin).port || '80');
  const attributes = '; Path=/; HttpOnly; SameSite=Strict' + (secure ? '; Secure' : '');
  const claims = token => {
    try {
      if (typeof token !== 'string' || token.length > 4096 || !TOKEN.test(token)) return null;
      const value = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
      return Number.isSafeInteger(value.sub) && value.sub > 0 ? value : null;
    } catch { return null; }
  };
  return {
    read(header = '') {
      const matches = header.split(';').map(part => part.trim()).filter(part => part.startsWith(name + '='));
      if (matches.length !== 1) return null;
      const token = matches[0].slice(name.length + 1);
      const payload = claims(token);
      // Claims are only used to detect tab/account mismatch. The API still verifies the JWT.
      return payload ? { token, accountId: payload.sub } : null;
    },
    set(token, remember, accountId) {
      const payload = claims(token);
      if (!payload || payload.sub !== accountId) throw Error('Invalid session response');
      const remaining = typeof payload.exp === 'number' ? Math.floor(payload.exp - Date.now() / 1000) : 86400;
      if (remaining <= 0) throw Error('Expired session response');
      return `${name}=${token}${attributes}` + (remember ? '; Max-Age=' + Math.min(remaining, 30 * 86400) : '');
    },
    clear: () => `${name}=${attributes}; Max-Age=0`,
  };
}
module.exports = { sessionCookies };
