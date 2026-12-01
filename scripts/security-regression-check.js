'use strict';
// Synthetic fixtures only; never run against a deployed application.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { cleanRemovedPhotos } = require('../server/photo-edit');
const { loadIntegrationEnvironment, verifyIntegrationDatabase } = require('./integration-environment');
let base;
const tag = crypto.randomBytes(12).toString('hex');
const ids = [];
let pool, safeDatabase = false;
const uploadDir = () => process.env.UNIMARKET_UPLOAD_DIR ? path.resolve(process.env.UNIMARKET_UPLOAD_DIR) : path.resolve(__dirname, '../uploads');
async function student(role) {
  const email = `security-qa-${tag}-${role}@patriots.uttyler.edu`;
  const id = (await pool.query('INSERT INTO users(email,display_name,verified) VALUES($1,$2,true) RETURNING id', [email, `QA ${role}`])).rows[0].id;
  ids.push(id);
  const token = crypto.randomBytes(32).toString('hex');
  await pool.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '15 minutes')", [crypto.createHash('sha256').update(token).digest('hex'), id]);
  const who = {id, token};
  // Confirm the HTTP server shares our database before making HTTP mutations.
  const me = await json('/api/auth/me', who, 200);
  assert.equal(me.user.id,id,'Fixture identity mismatch');
  assert.equal(me.user.email,email,'Fixture email mismatch');
  return who;
}
async function request(route, who, method='GET', body, origin) {
  const headers = {};
  if (who) headers.Cookie = `session=${who.token}`;
  if (origin) headers.Origin = origin;
  if (body !== undefined && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json'; body = JSON.stringify(body);
  }
  return fetch(base+route, {method,headers,body,redirect:'manual',signal:AbortSignal.timeout(20000)});
}
async function json(route, who, status, method='GET', body, origin) {
  const r = await request(route,who,method,body,origin);
  assert.equal(r.status,status,`${method} ${route}: unexpected status`);
  assert.match(r.headers.get('content-type')||'',/application\/json/);
  return r.json();
}
function multipart(buffer, manifest) {
  const form = new FormData();
  if (manifest !== undefined) form.append('manifest',JSON.stringify(manifest));
  if (buffer) form.append('photos',new Blob([buffer],{type:'image/png'}),'qa.png');
  return form;
}
async function run() {
  const config = loadIntegrationEnvironment({ http: true });
  base = config.origin;
  pool = require('../server/db');
  await verifyIntegrationDatabase(pool, config);
  safeDatabase = true;
  const owner=await student('owner'), other=await student('other');
  const payload={title:`QA security ${tag}`,price:12.34,category:'other',condition:'good',description:'Synthetic regression fixture'};
  const {id}=await json('/api/listings',owner,201,'POST',payload);
  const listing=`/api/listings/${id}`;
  assert.equal((await pool.query('SELECT seller_id FROM listings WHERE id=$1',[id])).rows[0]?.seller_id,owner.id);
  await json(`${listing}/edit`,null,401);
  await json(`${listing}/edit`,other,404);
  await json(`${listing}/edit`,other,404,'PATCH',{...payload,price:1});
  await json(`${listing}/price`,other,404,'PATCH',{price:1});
  await json(`${listing}/edit`,owner,403,'PATCH',{...payload,price:1},'https://example.invalid');
  assert.equal((await pool.query('SELECT price_cents FROM listings WHERE id=$1',[id])).rows[0].price_cents,1234);
  await json(`${listing}/edit`,owner,200,'PATCH',{...payload,price:23.45});
  assert.equal((await json(`${listing}/edit`,owner,200)).listing.price_cents,2345);
  console.log('PASS owner-only listing edits and cross-origin write protection');

  const png=await require('sharp')({create:{width:16,height:16,channels:3,background:'#335577'}}).png().toBuffer();
  await json(`${listing}/photos`,other,403,'POST',multipart(png));
  const {photos}=await json(`${listing}/photos`,owner,201,'POST',multipart(png));
  assert.equal(photos.length,1);
  const original=photos[0];
  assert.match(original.url,/^\/api\/listings\/photo-files\/[a-f0-9-]{36}\.webp$/);
  const image=await request(original.url,null);
  assert.equal(image.status,200);
  assert.match(image.headers.get('cache-control')||'',/no-store/);
  assert.equal(image.headers.get('content-type'),'image/webp');
  const originalBytes=Buffer.from(await image.arrayBuffer());
  assert.ok(originalBytes.length>0);
  await json(`${listing}/photos`,other,403,'PUT',multipart(null,{expected:[original.id],keep:[]}));
  await json(`${listing}/photos`,owner,400,'PUT',multipart(Buffer.from('not an image'),{expected:[original.id],keep:[]}));
  assert.deepEqual((await json(`${listing}/photos`,null,200)).photos,[original]);
  const retained=await request(original.url,null);
  assert.equal(retained.status,200);
  assert.deepEqual(Buffer.from(await retained.arrayBuffer()),originalBytes);
  console.log('PASS photo ownership, secure serving and failed replacement preservation');

  // Simulate a non-active fixture state, without creating a real transaction.
  await pool.query("UPDATE listings SET status='sold' WHERE id=$1 AND seller_id=$2",[id,owner.id]);
  await json(`${listing}/photos`,owner,409,'POST',multipart(png));
  await json(`${listing}/photos`,owner,409,'PUT',multipart(null,{expected:[original.id],keep:[]}));
  await json(`${listing}/edit`,owner,404,'PATCH',payload);
  await pool.query("UPDATE listings SET status='active' WHERE id=$1 AND seller_id=$2",[id,owner.id]);
  console.log('PASS non-active listing rejects metadata and photo mutations');

  const replacement=(await json(`${listing}/photos`,owner,200,'PUT',multipart(png,{expected:[original.id],keep:[]}))).photos[0];
  assert.notEqual(replacement.url,original.url);
  await json(original.url,null,404);
  await json(`${listing}/photos`,owner,409,'PUT',multipart(null,{expected:[original.id],keep:[]}));
  assert.equal((await json(`${listing}/photos`,null,200)).photos[0].id,replacement.id);
  await json(`${listing}/photos`,owner,200,'PUT',multipart(null,{expected:[replacement.id],keep:[]}));
  await json(replacement.url,null,404);
  assert.deepEqual((await json(`${listing}/photos`,null,200)).photos,[]);
  console.log('PASS stale photo edit rejected; replaced and removed URLs return 404');

  await json('/api/support/moderation/accounts',other,403);
  await json(`/api/support/moderation/accounts/${owner.id}`,other,403,'PATCH',{action:'suspend',reason:'QA'});
  await json('/api/auth/me',owner,200);
  await json('/api/auth/logout',owner,200,'POST');
  await json('/api/auth/me',owner,401);
  await json(`${listing}/edit`,owner,401);
  console.log('PASS moderator boundary and server-side logout revocation');
}
(async()=>{
  try { await run(); }
  finally {
    if (pool) try {
      if (safeDatabase && ids.length) {
        const rows=(await pool.query(`SELECT p.url FROM listing_photos p JOIN listings l ON l.id=p.listing_id JOIN users u ON u.id=l.seller_id WHERE u.id=ANY($1::int[]) AND u.email LIKE $2`,[ids,`security-qa-${tag}-%`])).rows;
        await pool.query('DELETE FROM users WHERE id=ANY($1::int[]) AND email LIKE $2',[ids,`security-qa-${tag}-%`]);
        await cleanRemovedPhotos(pool,uploadDir(),rows.map(r=>r.url));
        console.log('Temporary QA accounts and referenced photos removed.');
      }
    } finally { await pool.end(); }
  }
})().catch(error=>{console.error('Security regression failed:',error.code || error.name); if(error.code==='ERR_ASSERTION' || error.message.startsWith('Integration refused:')) console.error(error.message.split('\n')[0]); process.exitCode=1;});
