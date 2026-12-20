const enc = new TextEncoder();
export class Failure extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const fail = (status, message) => { throw new Failure(status, message); };
export function decode64(s) {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]+$/.test(s)) throw Error('Invalid encoding');
  const raw = atob(s.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}
export function base64(bytes) {
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
export const url64 = bytes => base64(bytes).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const json64 = value => url64(enc.encode(JSON.stringify(value)));
const unpack = s => JSON.parse(new TextDecoder().decode(decode64(s)));
export async function signJwt(payload, pem, header = { alg: 'RS256', typ: 'JWT' }) {
  const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----|\s/g, '')), c => c.charCodeAt(0));
  // GitHub supplies PKCS#1 PEM. Wrap it in a PKCS#8 PrivateKeyInfo for WebCrypto.
  const len = n => n < 128 ? [n] : (() => { const b = []; while (n) { b.unshift(n & 255); n >>>= 8; } return [128 | b.length, ...b]; })();
  let pkcs8 = der;
  if (pem.includes('BEGIN RSA PRIVATE KEY')) {
    const alg = [48, 13, 6, 9, 42, 134, 72, 134, 247, 13, 1, 1, 1, 5, 0];
    const octet = [4, ...len(der.length)];
    const size = 3 + alg.length + octet.length + der.length;
    pkcs8 = Uint8Array.from([48, ...len(size), 2, 1, 0, ...alg, ...octet, ...der]);
  }
  const key = await crypto.subtle.importKey('pkcs8', pkcs8, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const data = json64(header) + '.' + json64(payload);
  return data + '.' + url64(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(data))));
}
let keysCache;
export async function verifyFirebase(token, env, fetcher = fetch) {
  let stage = 'token';
  try {
    if (token.length > 8192) throw Error();
    const parts = token.split('.');
    if (parts.length !== 3) throw Error();
    const header = unpack(parts[0]), claims = unpack(parts[1]);
    const now = Math.floor(Date.now() / 1000);
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || header.kid.length > 128 ||
        claims.aud !== env.FIREBASE_PROJECT_ID || claims.iss !== 'https://securetoken.google.com/' + env.FIREBASE_PROJECT_ID ||
        typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 128 ||
        !Number.isInteger(claims.exp) || claims.exp <= now || !Number.isInteger(claims.iat) || claims.iat > now + 30 ||
        !Number.isInteger(claims.auth_time) || claims.auth_time > now + 30) throw Error();
    stage = 'signing-keys';
    if (!keysCache || keysCache.until < Date.now() || !keysCache.keys.some(k => k.kid === header.kid)) {
      const res = await fetcher('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com', { redirect: 'error', signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw Error();
      const { keys } = await res.json();
      const maxAge = Number(/max-age=(\d+)/i.exec(res.headers.get('cache-control') || '')?.[1] || 300);
      keysCache = { keys, until: Date.now() + Math.min(maxAge, 3600) * 1000 };
    }
    const jwk = keysCache.keys.find(k => k.kid === header.kid && k.kty === 'RSA' && k.alg === 'RS256' && k.use === 'sig');
    if (!jwk) throw Error();
    stage = 'signature';
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, decode64(parts[2]), enc.encode(parts[0] + '.' + parts[1]))) throw Error();
    if (!env.WEBSITE_MEDIA_ADMIN_UIDS.split(',').map(s => s.trim()).includes(claims.sub))
      fail(403, 'This account is not enabled for website publishing.');
    if (claims.email_verified !== true) fail(403, 'Verify your owner email in Firebase, then sign out and sign in again.');
    stage = 'account-lookup';
    const response = await fetcher('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(env.FIREBASE_WEB_API_KEY), {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: token }),
    });
    if (!response.ok) fail(503, 'Publisher account verification is unavailable. Check the Firebase service configuration.');
    const user = (await response.json()).users?.[0];
    if (!user || user.localId !== claims.sub || user.disabled === true || user.emailVerified !== true)
      fail(403, 'The Firebase owner account is disabled or not verified.');
    if (typeof user.validSince !== 'string' || !/^\d+$/.test(user.validSince))
      fail(503, 'Firebase did not return the account revocation status. Check publisher configuration.');
    if (claims.auth_time < Number(user.validSince)) fail(401, 'Your session was revoked. Sign out and sign in again.');
    return claims;
  } catch (error) {
    if (error instanceof Failure) throw error;
    if (stage === 'signing-keys' || stage === 'account-lookup')
      fail(503, 'Firebase verification service unavailable (' + stage + ').');
    fail(401, 'Publisher sign-in verification failed (' + stage + ').');
  }
}
async function receiptKey(secret) {
  if (typeof secret !== 'string' || secret.length < 32) throw Error('Missing receipt secret');
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
export async function seal(value, secret) {
  const data = json64(value);
  const mac = await crypto.subtle.sign('HMAC', await receiptKey(secret), enc.encode(data));
  return data + '.' + url64(new Uint8Array(mac));
}
export async function unseal(receipt, secret) {
  try {
    if (typeof receipt !== 'string' || receipt.length > 4096) throw Error();
    const [data, mac, extra] = receipt.split('.');
    if (!data || !mac || extra || !await crypto.subtle.verify('HMAC', await receiptKey(secret), decode64(mac), enc.encode(data))) throw Error();
    return unpack(data);
  } catch { fail(400, 'Invalid upload receipt. Select the images again.'); }
}
