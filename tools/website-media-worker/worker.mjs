import { Failure, fail, verifyFirebase, signJwt, seal, unseal, base64 } from './security.mjs';
import { cleanWebp } from './webp.mjs';

const idPattern = /^[0-9a-f]{32}$/;
const shaPattern = /^[0-9a-f]{40}$/;
const sections = new Set(['offers', 'gallery']);
const manifestPath = 'images/website-media.json';
const api = 'https://api.github.com';
const enc = new TextEncoder();
const path = item => `images/${item.section}/${item.id}.${item.ext}`;
const validText = (alt, caption) => typeof alt === 'string' && alt.trim().length > 0 && alt.length <= 160 &&
  typeof caption === 'string' && caption.length <= 100 && !/[\x00-\x1f\x7f]/.test(alt + caption);
const validItem = i => i && idPattern.test(i.id) && sections.has(i.section) && ['jpg','png','webp'].includes(i.ext) && validText(i.alt, i.caption);
const validManifest = m => m?.version === 1 && Array.isArray(m.items) && m.items.length <= 200 &&
  m.items.every(validItem) && new Set(m.items.map(i => i.id)).size === m.items.length;
function config(env) {
  for (const k of ['FIREBASE_PROJECT_ID','FIREBASE_WEB_API_KEY','WEBSITE_MEDIA_ADMIN_UIDS','ADMIN_ORIGIN',
    'PUBLIC_WEBSITE_URL','GITHUB_REPOSITORY','GITHUB_BRANCH','GITHUB_APP_ID','GITHUB_INSTALLATION_ID',
    'GITHUB_APP_PRIVATE_KEY_B64','UPLOAD_RECEIPT_SECRET']) if (!env[k]?.trim()) throw Error('Missing configuration');
  const origin = new URL(env.ADMIN_ORIGIN), website = new URL(env.PUBLIC_WEBSITE_URL);
  if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/' || website.protocol !== 'https:' ||
      website.username || website.password || website.search || website.hash ||
      !/^[\w.-]+\/[\w.-]+$/.test(env.GITHUB_REPOSITORY) ||
      !/^[\w-]+(?:\/[\w-]+)*$/.test(env.GITHUB_BRANCH) ||
      !/^\d+$/.test(env.GITHUB_APP_ID) || !/^\d+$/.test(env.GITHUB_INSTALLATION_ID) ||
      env.UPLOAD_RECEIPT_SECRET.length < 32) throw Error('Invalid configuration');
  if (!website.pathname.endsWith('/')) website.pathname += '/';
  return { origin: origin.origin, website };
}
async function readJson(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type') || '')) fail(415, 'Expected JSON.');
  const reader = req.body?.getReader();
  if (!reader) fail(400, 'Missing request.');
  const chunks = []; let size = 0;
  while (true) {
    const {value, done} = await reader.read(); if (done) break;
    size += value.length;
    if (size > 720000) { await reader.cancel(); fail(413, 'Image request is too large.'); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size); let pos = 0;
  for (const c of chunks) { bytes.set(c, pos); pos += c.length; }
  try {
    const value = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error();
    return value;
  } catch { fail(400, 'Invalid request.'); }
}
async function github(fetcher, route, token, method = 'GET', body, missing = false) {
  const res = await fetcher(api + route, { method, redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json', 'User-Agent': 'SSH-Website-Media' },
    body: body === undefined ? undefined : JSON.stringify(body) });
  if (missing && res.status === 404) return null;
  if (res.status === 409 || res.status === 422) fail(409, 'GitHub rejected the change. Refresh and check branch permissions.');
  if (!res.ok) fail(502, 'GitHub publishing is unavailable. Refresh before retrying.');
  return res.json();
}
async function appToken(env, fetcher) {
  const now = Math.floor(Date.now()/1000);
  const pem = atob(env.GITHUB_APP_PRIVATE_KEY_B64);
  const jwt = await signJwt({iat: now - 30, exp: now + 480, iss: env.GITHUB_APP_ID}, pem);
  const result = await github(fetcher, '/app/installations/' + env.GITHUB_INSTALLATION_ID + '/access_tokens', jwt, 'POST',
    {repositories: [env.GITHUB_REPOSITORY.split('/')[1]], permissions: {contents: 'write'}});
  return result.token;
}
export function createHandler(fetcher = fetch, verifier = verifyFirebase) {
  return async function handle(req, env) {
    let origin;
    const reply = (status, value) => new Response(value === null ? null : JSON.stringify(value), {status, headers: {
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer', 'Strict-Transport-Security': 'max-age=31536000',
      'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", Vary: 'Origin',
      ...(origin ? {'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization,Content-Type'} : {}) }});
    try {
      const cfg = config(env), url = new URL(req.url);
      const preview = url.searchParams.get('preview');
      if (url.protocol !== 'https:' || url.pathname !== '/media' ||
          (url.search && (url.searchParams.size !== 1 || !preview || !idPattern.test(preview) || !['GET','OPTIONS'].includes(req.method))))
        return reply(404, {error:'Not found.'});
      if (req.headers.get('origin') !== cfg.origin) return reply(403, {error:'Unauthorized origin.'});
      origin = cfg.origin;
      if (req.method === 'OPTIONS') return reply(204, null);
      if (!['GET','POST','DELETE'].includes(req.method)) return reply(405, {error:'Method not allowed.'});
      if (!env.MEDIA_LIMITER) throw Error('Missing rate limiter');
      const ip = req.headers.get('CF-Connecting-IP') || 'unknown';
      if (!(await env.MEDIA_LIMITER.limit({key: 'ip:' + ip})).success) fail(429, 'Please wait before retrying.');
      const header = req.headers.get('authorization') || '';
      if (!header.startsWith('Bearer ') || header.length > 8199) fail(401, 'Sign in again.');
      const claims = await verifier(header.slice(7), env, fetcher);
      if (req.method !== 'GET' && Math.floor(Date.now()/1000) - claims.auth_time > 600) fail(401, 'Sign in again before publishing or removing images.');
      if (!(await env.MEDIA_LIMITER.limit({key: 'uid:' + claims.sub})).success) fail(429, 'Please wait before retrying.');
      const body = req.method === 'GET' ? null : await readJson(req);
      if (body && !sections.has(body.section)) fail(400, 'Unknown website section.');
      const token = await appToken(env, fetcher);
      const call = (route, method, data, missing) => github(fetcher, '/repos/' + env.GITHUB_REPOSITORY + route, token, method, data, missing);
      if (req.method === 'POST' && body.stage === true) {
        if (!validText(body.alt, body.caption)) fail(400, 'Invalid image description.');
        const content = cleanWebp(body.image);
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(content)));
        const blob = await call('/git/blobs', 'POST', {content, encoding:'base64'});
        if (!shaPattern.test(blob.sha)) throw Error();
        const receipt = await seal({uid:claims.sub, section:body.section, alt:body.alt.trim(), caption:body.caption.trim(),
          sha:blob.sha, fingerprint:[...digest].map(x => x.toString(16).padStart(2,'0')).join(''),
          id:crypto.randomUUID().replaceAll('-',''), exp:Math.floor(Date.now()/1000)+900}, env.UPLOAD_RECEIPT_SECRET);
        return reply(200, {receipt});
      }
      const branch = env.GITHUB_BRANCH.split('/').map(encodeURIComponent).join('/');
      const ref = await call('/git/ref/heads/' + branch), head = ref.object.sha;
      if (!shaPattern.test(head)) throw Error();
      const file = await call('/contents/' + manifestPath + '?ref=' + head, 'GET', undefined, true);
      let items = [];
      if (file) {
        if (typeof file.content !== 'string' || file.content.length > 350000) fail(409, 'Invalid repository media list.');
        let manifest; try { manifest = JSON.parse(atob(file.content.replace(/\s/g,''))); } catch { fail(409, 'Invalid repository media list.'); }
        if (!validManifest(manifest)) fail(409, 'Invalid repository media list.');
        items = manifest.items;
      }
      const publicItems = list => list.map(({id,section,ext,alt,caption}) => ({id,section,ext,alt,caption,url:new URL(path({id,section,ext}),cfg.website).href}));
      const liveItems = async () => {
        try {
          const r = await fetcher(new URL(manifestPath,cfg.website).href + '?check=' + Date.now(), {redirect:'error', signal:AbortSignal.timeout(8000)});
          if (!r.ok) return null;
          const raw = await r.text(); if (raw.length > 256*1024) return null;
          const m = JSON.parse(raw); return validManifest(m) ? publicItems(m.items) : null;
        } catch { return null; }
      };
      const result = async commit => ({items:publicItems(items), liveItems:await liveItems(), ...(commit ? {commit} : {})});
      if (req.method === 'GET' && preview) {
        const item = items.find(i => i.id === preview);
        if (!item) fail(404, 'Image not found.');
        const image = await call('/contents/' + path(item) + '?ref=' + head);
        if (image.encoding !== 'base64' || typeof image.content !== 'string' || image.content.length > 950000)
          fail(502, 'Image preview unavailable.');
        const content = image.content.replace(/\s/g, '');
        return reply(200, {image: 'data:image/' + (item.ext === 'jpg' ? 'jpeg' : item.ext) + ';base64,' + content});
      }
      if (req.method === 'GET') return reply(200, await result());
      const added = [], removed = [];
      if (req.method === 'POST') {
        if (!Array.isArray(body.receipts) || !body.receipts.length || body.receipts.length > (body.section === 'offers' ? 15 : 1)) fail(400, 'Invalid upload batch.');
        const fingerprints = new Set(items.filter(i => i.section === body.section).map(i => i.fingerprint).filter(Boolean));
        for (const receipt of body.receipts) {
          const r = await unseal(receipt, env.UPLOAD_RECEIPT_SECRET);
          if (r.uid !== claims.sub || r.section !== body.section || !Number.isInteger(r.exp) || r.exp <= Date.now()/1000 ||
              !idPattern.test(r.id) || !shaPattern.test(r.sha) || !validText(r.alt,r.caption)) fail(400, 'Upload receipt expired or invalid.');
          if (fingerprints.has(r.fingerprint)) fail(409, 'Duplicate image detected.');
          fingerprints.add(r.fingerprint);
          added.push({item:{id:r.id,section:r.section,ext:'webp',alt:r.alt,caption:r.caption,fingerprint:r.fingerprint},sha:r.sha});
        }
        if (items.filter(i => i.section === body.section).length + added.length > (body.section === 'offers' ? 15 : 100)) fail(409, 'Remove old images first.');
        items = [...added.map(a => a.item), ...items];
      } else {
        if (body.all === true) {
          if (body.section !== 'offers' || !Array.isArray(body.expectedIds) || body.expectedIds.length > 15) fail(400, 'Invalid deletion.');
          removed.push(...items.filter(i => i.section === 'offers'));
          if (JSON.stringify(removed.map(i => i.id).sort()) !== JSON.stringify([...body.expectedIds].sort())) fail(409, 'Offer list changed. Refresh and confirm again.');
          if (!removed.length) return reply(200, await result());
        } else {
          if (!idPattern.test(body.id)) fail(400, 'Invalid image ID.');
          const item = items.find(i => i.id === body.id && i.section === body.section);
          if (!item) fail(404, 'Image not found.');
          removed.push(item);
        }
        const ids = new Set(removed.map(i => i.id)); items = items.filter(i => !ids.has(i.id));
      }
      const base = await call('/git/commits/' + head);
      const entry = path => ({path, mode:'100644', type:'blob'});
      const tree = await call('/git/trees','POST',{base_tree:base.tree.sha, tree:[
        ...removed.map(i => ({...entry(path(i)),sha:null})), ...added.map(a => ({...entry(path(a.item)),sha:a.sha})),
        {...entry(manifestPath),content:JSON.stringify({version:1,items},null,2)+'\n'}]});
      const commit = await call('/git/commits','POST',{message:'Website Media: ' + (added.length ? 'publish ' : 'remove ') + body.section + ' images',tree:tree.sha,parents:[head]});
      await call('/git/refs/heads/' + branch,'PATCH',{sha:commit.sha,force:false});
      return reply(200, await result(commit.sha));
    } catch (e) {
      return e instanceof Failure ? reply(e.status,{error:e.message}) : reply(503,{error:'Publishing service unavailable. Refresh before retrying.'});
    }
  };
}
export default {fetch:createHandler()};
