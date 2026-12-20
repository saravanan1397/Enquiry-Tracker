import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { signJwt, verifyFirebase, seal, unseal } from './security.mjs';
import { cleanWebp } from './webp.mjs';
import { createHandler } from './worker.mjs';

const pair = generateKeyPairSync('rsa', {modulusLength:2048});
const pem = pair.privateKey.export({type:'pkcs1',format:'pem'}).toString();
const jwk = {...pair.publicKey.export({format:'jwk'}), kid:'test', alg:'RS256', use:'sig'};
const env = {FIREBASE_PROJECT_ID:'project', FIREBASE_WEB_API_KEY:'key', WEBSITE_MEDIA_ADMIN_UIDS:'owner',
  ADMIN_ORIGIN:'https://admin.example', PUBLIC_WEBSITE_URL:'https://shop.example/', GITHUB_REPOSITORY:'org/site',
  GITHUB_BRANCH:'main', GITHUB_APP_ID:'123', GITHUB_INSTALLATION_ID:'456',
  GITHUB_APP_PRIVATE_KEY_B64:Buffer.from(pem).toString('base64'), UPLOAD_RECEIPT_SECRET:'s'.repeat(48),
  MEDIA_LIMITER:{limit:async () => ({success:true})}};
const now = Math.floor(Date.now()/1000);
const claims = {aud:'project',iss:'https://securetoken.google.com/project',sub:'owner',email_verified:true,
  iat:now,auth_time:now,exp:now+3600};
const token = await signJwt(claims,pem,{alg:'RS256',kid:'test'});
let account = {localId:'owner',emailVerified:true,validSince:'0',disabled:false};
const authFetch = async url => url.includes('/jwk/') ? Response.json({keys:[jwk]}) : Response.json({users:[account]});
const webp = 'data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA';

test('verify signed Firebase token, reject revoked, disabled and non-owner', async () => {
  assert.equal((await verifyFirebase(token,env,authFetch)).sub,'owner');
  account = {...account,validSince:String(now+1)};
  await assert.rejects(verifyFirebase(token,env,authFetch));
  account = {...account,validSince:'0',disabled:true};
  await assert.rejects(verifyFirebase(token,env,authFetch));
  account = {...account,disabled:false};
  await assert.rejects(verifyFirebase(token,{...env,WEBSITE_MEDIA_ADMIN_UIDS:'other'},authFetch));
  await assert.rejects(verifyFirebase(token.slice(0,-8)+'AAAAAAAA',env,authFetch));
});

test('a stale unverified token is rejected until Firebase issues a verified token', async () => {
  const unverified = await signJwt({...claims,email_verified:false},pem,{alg:'RS256',kid:'test'});
  const lookup = async url => url.includes('/jwk/') ? Response.json({keys:[jwk]}) :
    Response.json({users:[{localId:'owner',emailVerified:true,validSince:'0',disabled:false}]});
  await assert.rejects(verifyFirebase(unverified,env,lookup), /Verify your owner email/);
  assert.equal((await verifyFirebase(token,{...env,WEBSITE_MEDIA_ADMIN_UIDS:' other, owner '},lookup)).sub,'owner');
});
test('PKCS1 GitHub key signs and receipt tampering is rejected', async () => {
  const receipt = await seal({uid:'owner'},env.UPLOAD_RECEIPT_SECRET);
  assert.deepEqual(await unseal(receipt,env.UPLOAD_RECEIPT_SECRET),{uid:'owner'});
  await assert.rejects(unseal(receipt+'x',env.UPLOAD_RECEIPT_SECRET));
});
test('WebP container bounds and invalid data', () => {
  assert.ok(cleanWebp(webp).length > 0);
  assert.throws(() => cleanWebp('data:image/png;base64,AAAA'));
  assert.throws(() => cleanWebp(webp+'AAAA'));
});
test('origin, auth, rate limit and staged publish/delete flow', async () => {
  const sha = 'a'.repeat(40), id = 'b'.repeat(32);
  let manifest = null, commits = 0, staged = 0;
  const fetcher = async (url, opts={}) => {
    if (url.includes('googleapis.com')) return authFetch(url);
    if (url.startsWith('https://shop.example')) return new Response('',{status:404});
    const route = new URL(url).pathname;
    const body = opts.body && JSON.parse(opts.body);
    if (route.includes('/contents/images/offers/')) return Response.json({encoding:'base64', content:webp.split(',')[1]});
    if (route.startsWith('/app/installations/')) return Response.json({token:'installation'});
    if (route.endsWith('/git/blobs')) { staged++; return Response.json({sha}); }
    if (route.includes('/git/ref/heads/')) return Response.json({object:{sha}});
    if (route.includes('/contents/')) return manifest ? Response.json({content:Buffer.from(JSON.stringify(manifest)).toString('base64')}) : new Response('',{status:404});
    if (route.includes('/git/commits/') ) return Response.json({tree:{sha}});
    if (route.endsWith('/git/trees')) { manifest = JSON.parse(body.tree.at(-1).content); return Response.json({sha}); }
    if (route.endsWith('/git/commits')) { commits++; return Response.json({sha}); }
    if (route.includes('/git/refs/heads/')) { assert.equal(body.force,false); return Response.json({sha}); }
    throw Error('Unexpected request');
  };
  const handler = createHandler(fetcher);
  const send = (method, body, overrides={}) => handler(new Request('https://worker.example/media',{
    method,headers:{origin:env.ADMIN_ORIGIN,authorization:'Bearer '+token,'content-type':'application/json',...overrides},
    ...(body ? {body:JSON.stringify(body)} : {})}),env);
  assert.equal((await send('GET',null,{origin:'https://evil.example'})).status,403);
  assert.equal((await send('GET',null,{authorization:'Bearer invalid'})).status,401);
  const stage = await send('POST',{section:'offers',stage:true,image:webp,alt:'Offer',caption:''});
  assert.equal(stage.status,200);
  const {receipt} = await stage.json();
  assert.equal((await send('POST',{section:'offers',receipts:[receipt]})).status,200);
  const preview = await handler(new Request('https://worker.example/media?preview=' + manifest.items[0].id, {
    headers:{origin:env.ADMIN_ORIGIN,authorization:'Bearer '+token},
  }),env);
  assert.equal(preview.status,200);
  assert.equal((await preview.json()).image,webp);
  assert.equal((await handler(new Request('https://worker.example/media?preview=' + manifest.items[0].id, {
    headers:{origin:env.ADMIN_ORIGIN,authorization:'Bearer invalid'},
  }),env)).status,401);
  assert.equal(staged,1); assert.equal(commits,1);
  assert.equal((await send('DELETE',{section:'offers',all:true,expectedIds:[id]})).status,409);
  assert.equal((await send('DELETE',{section:'offers',all:true,expectedIds:manifest.items.map(i=>i.id)})).status,200);
  assert.equal(manifest.items.length,0); assert.equal(commits,2);
  env.MEDIA_LIMITER = {limit:async () => ({success:false})};
  assert.equal((await send('GET')).status,429);
});
