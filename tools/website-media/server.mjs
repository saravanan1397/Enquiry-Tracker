import { createServer } from 'node:http';
import { createHash, createSign, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const maxImageBytes = 3 * 1024 * 1024;
const maxBatch = 15;
const maxRequestBytes = 18 * 1024 * 1024;
const maxOutputBytes = 1024 * 1024;
const manifestPath = 'images/website-media.json';
const sections = new Set(['offers', 'gallery']);
const idPattern = /^[0-9a-f]{32}$/;
const branchPattern = /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/;
const api = 'https://api.github.com';
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');

class MediaError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function config(env) {
  const required = key => {
    if (!env[key]?.trim()) throw new Error('Missing ' + key);
    return env[key].trim();
  };
  const website = new URL(required('PUBLIC_WEBSITE_URL'));
  const origin = new URL(required('ADMIN_ORIGIN'));
  const repo = required('GITHUB_REPOSITORY');
  const branch = required('GITHUB_BRANCH');
  const root = env.GITHUB_PUBLISH_DIR || '';
  if (website.protocol !== 'https:' || website.username || website.password ||
      website.search || website.hash || origin.protocol !== 'https:' ||
      origin.href !== origin.origin + '/' ||
      !/^[\w.-]+\/[\w.-]+$/.test(repo) || !branchPattern.test(branch) ||
      (root && !branchPattern.test(root))) throw new Error('Invalid website, origin, repository, branch or publishing folder.');
  if (!website.pathname.endsWith('/')) website.pathname += '/';
  const editorUids = new Set(required('WEBSITE_MEDIA_ADMIN_UIDS').split(',').map(v => v.trim()).filter(Boolean));
  if (!editorUids.size) throw new Error('At least one authorized admin UID is required.');
  return {
    website, origin: origin.origin, repo, branch, root: root ? root + '/' : '',
    project: required('FIREBASE_PROJECT_ID'), editorUids,
    appId: required('GITHUB_APP_ID'), installation: required('GITHUB_INSTALLATION_ID'),
    privateKey: Buffer.from(required('GITHUB_APP_PRIVATE_KEY_B64'), 'base64').toString('utf8'),
  };
}

async function authorize(header, cfg, verifier, mutation) {
  if (!header?.startsWith('Bearer ') || header.length > 8192) throw new MediaError(401, 'Sign in again.');
  let claims;
  try {
    claims = await verifier(header.slice(7));
  } catch { throw new MediaError(401, 'Sign-in could not be verified. Sign in again.'); }
  const now = Math.floor(Date.now() / 1000);
  if (claims?.aud !== cfg.project || claims.iss !== 'https://securetoken.google.com/' + cfg.project ||
      typeof claims.uid !== 'string' || !claims.uid || claims.email_verified !== true ||
      !Number.isInteger(claims.auth_time) || claims.auth_time > now + 30 ||
      !Number.isInteger(claims.exp) || claims.exp <= now) {
    throw new MediaError(401, 'A verified admin sign-in is required.');
  }
  if (!cfg.editorUids.has(claims.uid)) throw new MediaError(403, 'Your account cannot publish website images.');
  if (mutation && now - claims.auth_time > 600) {
    throw new MediaError(401, 'For your security, sign in again before publishing or removing images.');
  }
  return claims.uid;
}

async function readJson(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
    throw new MediaError(415, 'Expected JSON.');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxRequestBytes) throw new MediaError(413, 'The selected batch is too large.');
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data;
  } catch { throw new MediaError(400, 'Invalid request.'); }
}

export function parseImage(data) {
  const matched = typeof data === 'string' &&
    /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
  if (!matched) throw new MediaError(400, 'Choose a JPEG, PNG or WebP image.');
  const bytes = Buffer.from(matched[2], 'base64');
  if (bytes.length < 16 || bytes.length > maxImageBytes || bytes.toString('base64') !== matched[2]) {
    throw new MediaError(400, 'Image data is invalid or larger than 3 MB.');
  }
  const type = matched[1];
  const valid = type === 'jpeg' ? bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255])) &&
      bytes.at(-2) === 255 && bytes.at(-1) === 217
    : type === 'png' ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  if (!valid) throw new MediaError(400, 'The file does not match its image type.');
  return { data: matched[2], bytes, ext: type === 'jpeg' ? 'jpg' : type };
}

export async function optimizeImage(data) {
  const source = parseImage(data);
  const { default: sharp } = await import('sharp');
  try {
    const image = sharp(source.bytes, { limitInputPixels: 24_000_000, failOn: 'warning' });
    const metadata = await image.metadata();
    const expected = source.ext === 'jpg' ? 'jpeg' : source.ext;
    if (metadata.format !== expected || (metadata.pages ?? 1) !== 1 ||
        !metadata.width || !metadata.height) throw new Error();
    // Re-encoding strips source metadata, trailing payloads and embedded thumbnails.
    const pipeline = image.rotate().resize({
      width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true,
    });
    let output = await pipeline.clone().webp({ quality: 88 }).toBuffer();
    if (output.length > maxOutputBytes) output = await pipeline.clone().webp({ quality: 78 }).toBuffer();
    if (output.length > maxOutputBytes) throw new Error();
    return { data: output.toString('base64'), ext: 'webp' };
  } catch { throw new MediaError(400, 'An image is invalid, animated, too large, or could not be optimized.'); }
}

const itemPath = item => 'images/' + item.section + '/' + item.id + '.' + item.ext;
const safeItem = item => item && typeof item.id === 'string' && idPattern.test(item.id) && sections.has(item.section) &&
  ['jpg', 'png', 'webp'].includes(item.ext) && typeof item.alt === 'string' &&
  item.alt.length <= 160 && typeof item.caption === 'string' && item.caption.length <= 100;
const safeManifest = manifest => manifest?.version === 1 && Array.isArray(manifest.items) &&
  manifest.items.length <= 200 && manifest.items.every(safeItem) &&
  new Set(manifest.items.map(item => item.id)).size === manifest.items.length;

async function github(path, token, fetcher, { method = 'GET', body, missing = false } = {}) {
  const res = await fetcher(api + path, {
    method, signal: AbortSignal.timeout(15000),
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json', 'User-Agent': 'SSH-Website-Media' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (missing && res.status === 404) return null;
  if (!res.ok) {
    if (res.status === 409 || res.status === 422) throw new MediaError(409, 'GitHub rejected the change. Refresh and check branch permissions before retrying.');
    throw new MediaError(502, 'GitHub refused or could not complete the request. Check the app installation and repository settings.');
  }
  return res.json();
}

async function installationToken(cfg, fetcher) {
  const now = Math.floor(Date.now() / 1000);
  const text = b64({ alg: 'RS256', typ: 'JWT' }) + '.' + b64({ iat: now - 30, exp: now + 480, iss: cfg.appId });
  const jwt = text + '.' + createSign('RSA-SHA256').update(text).sign(cfg.privateKey, 'base64url');
  const result = await github('/app/installations/' + encodeURIComponent(cfg.installation) + '/access_tokens',
    jwt, fetcher, { method: 'POST', body: { repositories: [cfg.repo.split('/')[1]], permissions: { contents: 'write' } } });
  return result.token;
}

export function createMediaServer(cfg, fetcher = fetch, { verifier, optimize = optimizeImage } = {}) {
  if (typeof verifier !== 'function') throw new Error('Revocation-aware Firebase authentication is required.');
  const repoPath = '/repos/' + cfg.repo;
  const branchRef = cfg.branch.split('/').map(encodeURIComponent).join('/');
  const publicItems = items => items.map(({id, section, ext, alt, caption}) => ({
    id, section, ext, alt, caption, url: new URL(itemPath({id, section, ext}), cfg.website).href,
  }));
  const limits = new Map();
  let mutationActive = false;
  let authorizationActive = 0;
  function rateLimit(uid, mutation) {
    const key = uid + (mutation ? ':write' : ':read');
    const now = Date.now();
    const previous = limits.get(key);
    const value = previous && now - previous.start < 60_000 ? previous : { start: now, count: 0 };
    value.count++;
    limits.set(key, value);
    if (value.count > (mutation ? 5 : 30)) throw new MediaError(429, 'Please wait before trying again.');
  }
  async function liveItems() {
    try {
      const url = new URL(manifestPath, cfg.website);
      url.searchParams.set('check', String(Date.now()));
      const response = await fetcher(url.href, { signal: AbortSignal.timeout(8000), redirect: 'error', cache: 'no-store' });
      if (!response.ok) return null;
      const raw = await response.text();
      if (raw.length > 256 * 1024) return null;
      const manifest = JSON.parse(raw);
      return safeManifest(manifest) ? publicItems(manifest.items) : null;
    } catch { return null; }
  }
  const responseItems = async (items, commit) => ({ items: publicItems(items), liveItems: await liveItems(),
    ...(commit ? { commit } : {}) });
  return createServer(async (req, res) => {
    let acquired = false;
    function send(status, payload) {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
        'Strict-Transport-Security': 'max-age=31536000', Vary: 'Origin' });
      res.end(JSON.stringify(payload));
    }
    try {
      if (req.url !== '/media') return send(404, { error: 'Not found.' });
      if (req.headers.origin !== cfg.origin) return send(403, { error: 'This admin website is not authorized.' });
      res.setHeader('Access-Control-Allow-Origin', cfg.origin);
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
          'Access-Control-Allow-Headers': 'Authorization,Content-Type', Vary: 'Origin' }).end();
        return;
      }
      if (!['GET', 'POST', 'DELETE'].includes(req.method)) return send(405, { error: 'Method not allowed.' });
      const mutation = req.method !== 'GET';
      if (authorizationActive >= 8) return send(503, { error: 'Publishing service is busy. Try again shortly.' });
      authorizationActive++;
      let uid;
      try { uid = await authorize(req.headers.authorization, cfg, verifier, mutation); }
      finally { authorizationActive--; }
      rateLimit(uid, mutation);
      if (mutation) {
        if (mutationActive) throw new MediaError(409, 'Another publishing change is underway. Refresh and retry.');
        acquired = mutationActive = true;
      }
      const request = req.method === 'GET' ? null : await readJson(req);
      const added = [], removed = [];
      const images = [];
      if (request) {
        if (!sections.has(request.section)) throw new MediaError(400, 'Unknown website section.');
        if (req.method === 'POST') {
          const batch = request.images ?? [request];
          if (!Array.isArray(batch) || !batch.length || batch.length > (request.section === 'offers' ? maxBatch : 1))
            throw new MediaError(400, 'Select between 1 and 15 offer images, or one gallery photo.');
          for (const item of batch) {
            if (!item || typeof item.alt !== 'string' || !item.alt.trim() || item.alt.trim().length > 160 ||
                typeof item.caption !== 'string' || item.caption.trim().length > 100 ||
                /[\x00-\x1f\x7f]/.test(item.alt + item.caption)) {
              throw new MediaError(400, 'Provide a short plain-text image description and optional caption.');
            }
            const image = await optimize(item.image);
            images.push(image);
            added.push({ id: randomUUID().replaceAll('-', ''), section: request.section, ext: image.ext,
              alt: item.alt.trim(), caption: item.caption.trim(),
              fingerprint: createHash('sha256').update(image.data).digest('hex') });
          }
        } else if (request.all === true) {
          if (request.section !== 'offers' || !Array.isArray(request.expectedIds) ||
              request.expectedIds.length > 100 || !request.expectedIds.every(id => typeof id === 'string' && idPattern.test(id)) ||
              new Set(request.expectedIds).size !== request.expectedIds.length)
            throw new MediaError(400, 'Invalid offer removal request.');
        } else if (typeof request.id !== 'string' || !idPattern.test(request.id)) {
          throw new MediaError(400, 'Invalid image ID.');
        }
      }
      const token = await installationToken(cfg, fetcher);
      const call = (path, options) => github(repoPath + path, token, fetcher, options);
      const ref = await call('/git/ref/heads/' + branchRef);
      const head = ref.object.sha;
      const file = await call('/contents/' + cfg.root + manifestPath + '?ref=' + encodeURIComponent(head), { missing: true });
      let items = [];
      if (file) {
        const decoded = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'));
        if (!safeManifest(decoded)) {
          throw new MediaError(409, 'The repository media list is invalid; no files were changed.');
        }
        items = decoded.items;
      }
      if (req.method === 'GET') return send(200, await responseItems(items));
      if (added.length) {
        const current = items.filter(item => item.section === request.section);
        const fingerprints = new Set(current.map(item => item.fingerprint).filter(Boolean));
        for (const item of added) {
          if (fingerprints.has(item.fingerprint)) throw new MediaError(409, 'Duplicate image detected. No images were published.');
          fingerprints.add(item.fingerprint);
        }
        if (current.length + added.length > (request.section === 'offers' ? maxBatch : 100))
          throw new MediaError(409, 'The section would exceed its image limit. Remove old images first.');
        items = [...added, ...items];
      } else {
        if (request.all === true) {
          removed.push(...items.filter(item => item.section === 'offers'));
          const actual = removed.map(item => item.id).sort();
          if (JSON.stringify(actual) !== JSON.stringify([...request.expectedIds].sort()))
            throw new MediaError(409, 'The offer list changed. Refresh and confirm deletion again.');
          if (!removed.length) return send(200, await responseItems(items));
        } else {
          const item = items.find(item => item.id === request.id && item.section === request.section);
          if (!item) throw new MediaError(404, 'Image not found. Refresh your list.');
          removed.push(item);
        }
        const ids = new Set(removed.map(item => item.id));
        items = items.filter(item => !ids.has(item.id));
      }
      const base = await call('/git/commits/' + head);
      const entry = path => ({ path: cfg.root + path, mode: '100644', type: 'blob' });
      const entries = removed.map(item => ({ ...entry(itemPath(item)), sha: null }));
      // Each batch is committed with the manifest in one non-force branch update.
      for (let i = 0; i < added.length; i += 4) {
        const slice = added.slice(i, i + 4);
        const blobs = await Promise.all(slice.map((_, j) =>
          call('/git/blobs', { method: 'POST', body: { content: images[i + j].data, encoding: 'base64' } })));
        entries.push(...slice.map((item, j) => ({ ...entry(itemPath(item)), sha: blobs[j].sha })));
      }
      const tree = await call('/git/trees', { method: 'POST', body: { base_tree: base.tree.sha, tree: [
        ...entries,
        { ...entry(manifestPath), content: JSON.stringify({ version: 1, items }, null, 2) + '\n' },
      ] } });
      const commit = await call('/git/commits', { method: 'POST', body: {
        message: 'Website Media: ' + (added.length ? 'publish ' : 'remove ') + request.section + ' images',
        tree: tree.sha, parents: [head],
      } });
      await call('/git/refs/heads/' + branchRef, { method: 'PATCH', body: { sha: commit.sha, force: false } });
      return send(200, await responseItems(items, commit.sha));
    } catch (err) {
      if (err instanceof MediaError) return send(err.status, { error: err.message });
      return send(502, { error: 'Publishing service unavailable. Refresh the list before retrying.' });
    } finally {
      if (acquired) mutationActive = false;
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cfg = config(process.env);
  const { initializeApp, applicationDefault } = await import('firebase-admin/app');
  const { getAuth } = await import('firebase-admin/auth');
  const auth = getAuth(initializeApp({ credential: applicationDefault(), projectId: cfg.project }));
  const server = createMediaServer(cfg, fetch, { verifier: token => auth.verifyIdToken(token, true) });
  server.requestTimeout = 90000;
  server.headersTimeout = 10000;
  server.listen(Number(process.env.PORT || 8080), '0.0.0.0');
}
