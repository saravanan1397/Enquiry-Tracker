import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { createMediaServer, parseImage, optimizeImage } from './server.mjs';
import sharp from 'sharp';

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVwQAAAAASUVORK5CYII=';
test('validates image size, type and signature', () => {
  assert.equal(parseImage(png).ext, 'png');
  assert.throws(() => parseImage(png.replace('/png', '/jpeg')), /match/);
  assert.throws(() => parseImage('data:image/svg+xml;base64,PHN2Zz4='), /Choose/);
  assert.throws(() => parseImage('data:image/png;base64,' + Buffer.alloc(3 * 1024 * 1024 + 1).toString('base64')), /3 MB/);
});

test('re-encodes images and rejects invalid or oversized pixels', async () => {
  const original = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: '#ffab00' } }).png().toBuffer();
  const result = await optimizeImage('data:image/png;base64,' + original.toString('base64'));
  assert.equal(result.ext, 'webp');
  const meta = await sharp(Buffer.from(result.data, 'base64')).metadata();
  assert.equal(meta.width, 1920);
  assert.equal(meta.height, 960);
  assert.equal(meta.exif, undefined);
  await assert.rejects(optimizeImage('data:image/png;base64,' + Buffer.concat([
    Buffer.from([137,80,78,71,13,10,26,10]), Buffer.alloc(20)
  ]).toString('base64')), /invalid/);
});

test('authorizes edits and commits the image and listing together', async (t) => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const cfg = {
    website: new URL('https://shop.example/'), origin: 'https://admin.example',
    repo: 'example/shop', branch: 'main', root: 'docs/',
    project: 'test-project', editorUids: new Set(['publisher']),
    appId: '123', installation: '456', privateKey,
  };
  let items = null, pending, commitCount = 0;
  const commits = [];
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
  const fetcher = async (url, options) => {
    const path = new URL(url).pathname;
    const body = options.body && JSON.parse(options.body);
    if (url.startsWith('https://shop.example/')) return json({ version: 1, items: items ?? [] });
    if (path.endsWith('/access_tokens')) return json({ token: 'installation' });
    if (path.endsWith('/git/ref/heads/main')) return json({ object: { sha: 'head' } });
    if (path.endsWith('/contents/docs/images/website-media.json')) {
      return items ? json({ content: Buffer.from(JSON.stringify({ version: 1, items })).toString('base64') }) : json({}, 404);
    }
    if (path.endsWith('/git/commits/head')) return json({ tree: { sha: 'base-tree' } });
    if (path.endsWith('/git/blobs')) return json({ sha: 'blob' });
    if (path.endsWith('/git/trees')) {
      for (const entry of body.tree.slice(0, -1)) {
        assert.match(entry.path, /^docs\/images\/offers\/[0-9a-f]+\.png$/);
        assert.ok(entry.sha === null || entry.sha === 'blob');
      }
      assert.equal(body.tree.at(-1).path, 'docs/images/website-media.json');
      pending = JSON.parse(body.tree.at(-1).content).items;
      commits.push(body.tree);
      return json({ sha: 'tree' });
    }
    if (path.endsWith('/git/commits')) {
      assert.deepEqual(body.parents, ['head']);
      return json({ sha: 'commit' });
    }
    if (path.endsWith('/git/refs/heads/main')) {
      assert.deepEqual(body, { sha: 'commit', force: false });
      items = pending;
      commitCount++;
      return json({});
    }
    throw Error('Unexpected remote request: ' + url);
  };
  const server = createMediaServer(cfg, fetcher, {
    verifier: async token => {
      if (token === 'revoked') throw Error('revoked');
      const [, encoded] = token.split('.');
      return JSON.parse(Buffer.from(encoded, 'base64url'));
    },
    optimize: async data => parseImage(data),
  });
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/media';
  const token = (uid, authAge = 0) => {
    const encode = x => Buffer.from(JSON.stringify(x)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const text = encode({ alg: 'RS256', kid: 'test' }) + '.' + encode({
      aud: cfg.project, iss: 'https://securetoken.google.com/' + cfg.project,
      sub: uid, uid, email_verified: true, exp: now + 60, iat: now, auth_time: now - authAge,
    });
    return text + '.' + sign('RSA-SHA256', Buffer.from(text), privateKey).toString('base64url');
  };
  const send = (method, body, uid = 'publisher', origin = cfg.origin, authAge = 0) => fetch(url, {
    method, headers: { Origin: origin, Authorization: 'Bearer ' + token(uid, authAge), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const upload = { section: 'offers', image: png, alt: 'Sample', caption: '' };
  assert.equal((await send('POST', upload, 'promoter')).status, 403);
  assert.equal((await send('POST', upload, 'publisher', 'https://other.example')).status, 403);
  assert.equal((await send('POST', upload, 'publisher', cfg.origin, 601)).status, 401);
  assert.equal(commitCount, 0);
  const published = await send('POST', upload);
  assert.equal(published.status, 200);
  const { items: [item] } = await published.json();
  assert.match(item.url, /^https:\/\/shop\.example\/images\/offers\//);
  assert.equal((await send('POST', upload)).status, 409);
  assert.equal(commitCount, 1);
  assert.equal((await send('DELETE', { section: 'gallery', id: item.id })).status, 404);
  const removed = await send('DELETE', { section: 'offers', id: item.id });
  assert.equal(removed.status, 200);
  assert.deepEqual((await removed.json()).items, []);
  assert.equal(commitCount, 2);
});

test('batch validation and atomic deletion use strict section and manifest IDs', async (t) => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const cfg = { website: new URL('https://shop.example/'), origin: 'https://admin.example',
    repo: 'example/shop', branch: 'main', root: '', project: 'test-project',
    editorUids: new Set(['publisher']), appId: '123', installation: '456', privateKey };
  let items = [{ id: 'a'.repeat(32), section: 'gallery', ext: 'png', alt: 'Gallery', caption: '' }];
  let pending, tree, commits = 0;
  const json = (body, status = 200) => new Response(JSON.stringify(body), {status});
  const fetcher = async (url, options) => {
    const path = new URL(url).pathname, body=options.body && JSON.parse(options.body);
    if (url.startsWith('https://shop.example/')) return json({version:1,items});
    if (path.endsWith('/access_tokens')) return json({token:'test'});
    if (path.endsWith('/git/ref/heads/main')) return json({object:{sha:'head'}});
    if (path.endsWith('/contents/images/website-media.json')) return json({content:
      Buffer.from(JSON.stringify({version:1,items})).toString('base64')});
    if (path.endsWith('/git/commits/head')) return json({tree:{sha:'base'}});
    if (path.endsWith('/git/blobs')) return json({sha:'blob'});
    if (path.endsWith('/git/trees')) {
      tree=body.tree;pending=JSON.parse(tree.at(-1).content).items;return json({sha:'tree'});
    }
    if (path.endsWith('/git/commits')) return json({sha:'commit'});
    if (path.endsWith('/git/refs/heads/main')) {
      assert.equal(body.force,false);items=pending;commits++;return json({});
    }
    throw Error('Unexpected request');
  };
  const verifier = async token => {
    if (token !== 'authorized') throw Error('revoked');
    const now=Math.floor(Date.now()/1000);
    return {uid:'publisher',aud:cfg.project,iss:'https://securetoken.google.com/'+cfg.project,
      email_verified:true,auth_time:now,exp:now+60};
  };
  const server = createMediaServer(cfg,fetcher,{verifier,optimize:async data=>({data,ext:'webp'})});
  server.listen(0,'127.0.0.1');t.after(()=>server.close());await once(server,'listening');
  const send=(method,body,token='authorized')=>fetch('http://127.0.0.1:'+server.address().port+'/media',{
    method,headers:{Origin:cfg.origin,Authorization:'Bearer '+token,'Content-Type':'application/json'},
    body:body?JSON.stringify(body):undefined});
  const batch=Array.from({length:15},(_,i)=>({image:'unique-'+i,alt:'Offer '+i,caption:''}));
  assert.equal((await send('POST',{section:'offers',images:batch},'revoked')).status,401);
  assert.equal((await send('POST',{section:'offers',images:[...batch,batch[0]]})).status,400);
  const published=await send('POST',{section:'offers',images:batch});
  assert.equal(published.status,200);assert.equal(commits,1);
  assert.equal(tree.length,16);const expectedIds=items.filter(i=>i.section==='offers').map(i=>i.id);
  assert.equal(expectedIds.length,15);
  assert.equal((await send('DELETE',{section:'offers',all:true,expectedIds:[]})).status,409);
  const deleted=await send('DELETE',{section:'offers',all:true,expectedIds});
  assert.equal(deleted.status,200);assert.equal(commits,2);
  assert.equal(tree.length,16);assert.ok(tree.slice(0,-1).every(e=>e.sha===null&&e.path.startsWith('images/offers/')));
  assert.equal(items.length,1);assert.equal(items[0].section,'gallery');
  const response=await deleted.json();assert.equal(response.liveItems.length,1);
});
