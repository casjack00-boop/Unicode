const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parsePhotoEdit, editPhotoBatch, uploadedFilename, cleanRemovedPhotos, photoIsReferenced } = require('../server/photo-edit');
const old = '/api/listings/photo-files/12345678-1234-4234-8234-123456789abc.webp';
const fresh = '/api/listings/photo-files/12345678-1234-4234-8234-123456789abd.webp';
const original = [{id:1,url:old,position:1},{id:2,url:'/images/listings/desk.jpg',position:2},{id:3,url:'/images/listings/book.jpg',position:3}];
function fixture({owner=42,status='active',rows=original,failInsert=false}={}) {
  const calls=[]; let released=false;
  const client={async query(sql,params){
    calls.push({sql,params});
    if (sql.startsWith('SELECT seller_id')) return {rowCount:1,rows:[{seller_id:owner,status}]};
    if (sql.startsWith('SELECT id,url')) return {rows};
    if (sql.startsWith('INSERT')) { if (failInsert) throw new Error('failed insert'); return {rows:[{id:10,url:params[1],position:params[2]}]}; }
    return {rows:[]};
  },release(){released=true;}};
  return {pool:{connect:async()=>client},calls, released:()=>released};
}
test('photo manifests allow removal of all photos and reject duplicate, unknown or excessive selections',()=>{
  assert.deepEqual(parsePhotoEdit('{"expected":[1,2,3],"keep":[]}',0),{expected:[1,2,3],keep:[]});
  for(const bad of [{expected:[1,1],keep:[]},{expected:[1],keep:[2]},{expected:[1],keep:[1,1]},{expected:['1'],keep:[]}, {expected:[2147483648],keep:[]}]) assert.throws(()=>parsePhotoEdit(JSON.stringify(bad),0),{status:400});
  assert.throws(()=>parsePhotoEdit('{"expected":[1,2,3],"keep":[1,2,3]}',1),{status:400});
  assert.throws(()=>parsePhotoEdit(['{}'],0),{status:400});
});
test('replacement at maximum capacity removes only selected rows and fills free positions atomically',async()=>{
  const f=fixture(); const result=await editPhotoBatch(f.pool,7,42,{expected:[1,2,3],keep:[2,3]},[fresh]);
  assert.deepEqual(result.removed,[old]); assert.deepEqual(result.photos,[{id:10,url:fresh,position:1},original[1],original[2]]);
  assert.match(f.calls[1].sql,/FOR UPDATE/); assert.deepEqual(f.calls[3].params,[7,[1]]);
  assert.deepEqual(f.calls[4].params,[7,fresh,1]); assert.equal(f.calls.at(-1).sql,'COMMIT'); assert.ok(f.released());
});
test('remove all photos without uploading anything',async()=>{
  const f=fixture(); const result=await editPhotoBatch(f.pool,7,42,{expected:[1,2,3],keep:[]},[]);
  assert.deepEqual(result.photos,[]); assert.deepEqual(result.removed,original.map(p=>p.url)); assert.deepEqual(f.calls[3].params,[7,[1,2,3]]);
});
test('nonowners, reserved listings and stale photo selections cannot mutate rows',async()=>{
  for(const [opts,manifest,code] of [[{owner:99},{expected:[1,2,3],keep:[]},403],[{status:'reserved'},{expected:[1,2,3],keep:[]},409],[{},{expected:[1,2],keep:[]},409]]) {
    const f=fixture(opts); await assert.rejects(editPhotoBatch(f.pool,7,42,manifest,[]),{status:code});
    assert.equal(f.calls.at(-1).sql,'ROLLBACK'); assert.ok(!f.calls.some(c=>/^(DELETE|INSERT)/.test(c.sql))); assert.ok(f.released());
  }
});
test('failed replacement rolls back the selected deletion rather than committing a partial batch',async()=>{
  const f=fixture({failInsert:true}); await assert.rejects(editPhotoBatch(f.pool,7,42,{expected:[1,2,3],keep:[2,3]},[fresh]));
  assert.ok(f.calls.some(c=>c.sql.startsWith('DELETE'))); assert.equal(f.calls.at(-1).sql,'ROLLBACK'); assert.ok(f.released());
});
test('cleanup only unlinks generated unreferenced upload names, never shared or static files',async()=>{
  const queried=[], deleted=[]; const pool={query:async(sql,[url])=>{queried.push(url);return {rows:url===fresh?[{}]:[]};}};
  await cleanRemovedPhotos(pool,'/safe',[old,fresh,'/images/listings/desk.jpg','/api/listings/photo-files/../secret',old],async file=>deleted.push(file));
  assert.deepEqual(queried,[old,fresh]); assert.deepEqual(deleted,[path.join('/safe',uploadedFilename(old))]);
  assert.equal(await photoIsReferenced(pool,old),false); assert.equal(await photoIsReferenced(pool,fresh),true);
});
test('owner-only photo endpoint uses bounded multipart handler and file serving checks DB before sendFile',()=>{
  const text=fs.readFileSync(path.join(__dirname,'../server/routes/photos.js'),'utf8');
  assert.match(text,/router\.put\('\/:id\/photos', requireUser, requireLogin, requireListingOwner, receivePhotoBatch\(true\)\)/);
  assert.match(text,/photoIsReferenced\(db,[\s\S]+?return res\.status\(404\)[\s\S]+?res\.sendFile/);
  assert.match(text,/'Cache-Control': 'no-store'/); assert.doesNotMatch(text,/immutable/);
});
test('edit form loads real photo identities and submits selection and files to PUT only when changed',()=>{
  const read=file=>fs.readFileSync(path.join(__dirname,'../public',file),'utf8');
  assert.match(read('seller-tools.js'),/setExistingPhotos\(item\.photos\)/);
  assert.match(read('post.js'),/expected: expectedPhotoIds, keep: photos\.filter\(existingPhoto\)/);
  assert.match(read('post.js'),/method: 'PUT'/); assert.match(read('post.js'),/if \(photoEditNeeded\(\)\)/);
  assert.match(read('post.js'),/if \(existingPhoto\(file\)\) img\.src = file\.url/);
  assert.doesNotMatch(read('seller-tools.js'),/new-photo-panel.*hidden = true/);
});
