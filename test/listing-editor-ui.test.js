const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = name => fs.readFileSync(path.join(__dirname, '../public', name), 'utf8');
function fixture(response) {
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, {hidden:true, open:false, href:'', addEventListener(){}});
    return nodes.get(id);
  };
  const context = vm.createContext({
    document:{getElementById:get, querySelectorAll:()=>[], addEventListener(){}},
    window:{addEventListener(){}}, fetch:async (...args)=>{assert.equal(args[0],'/api/auth/me'); assert.equal(args[1].cache,'no-store'); return response;},
    encodeURIComponent, console
  });
  // Exercise the actual owner-menu function without starting the unrelated listing loader.
  vm.runInContext(source('item.js').replace(/\bloadListing\(\);\s*$/, ''), context);
  return {get, run: listing => context.showOwnerActions(listing)};
}
test('owner menu uses verified session identity and shows Edit only for active listings', async () => {
  const s = fixture({ok:true,json:async()=>({user:{id:42}})});
  await s.run({id:7,seller_id:'42',status:'active'});
  assert.equal(s.get('listing-owner-menu').hidden,false);
  assert.equal(s.get('edit-own-listing').hidden,false);
  assert.equal(s.get('edit-own-listing').href,'/post.html?edit=7&from=item');
  await s.run({id:7,seller_id:42,status:'reserved'});
  assert.equal(s.get('listing-owner-menu').hidden,false);
  assert.equal(s.get('edit-own-listing').hidden,true);
});
test('owner controls stay hidden for other accounts and anonymous visitors', async () => {
  for (const response of [{ok:true,json:async()=>({user:{id:99}})},{ok:false},{ok:true,json:async()=>({})}]) {
    const s=fixture(response);
    await s.run({id:7,seller_id:42,status:'active'});
    assert.equal(s.get('listing-owner-menu').hidden,true);
    assert.equal(s.get('edit-own-listing').hidden,true);
  }
});
test('both entry points share the post editor and edit saves use PATCH rather than creating a new listing', () => {
  assert.match(source('my-listings.js'), /edit\.href = '\/post\.html\?edit='/);
  assert.match(source('item.js'), /edit\.href = '\/post\.html\?edit='/);
  assert.match(source('post.js'), /if \(editingListing\) \{[\s\S]+?'\/edit',[\s\S]+?method: 'PATCH'[\s\S]+?return;\s*\}\s*\/\/ 1\. Create the listing/);
  assert.match(source('seller-tools.js'), /if \(editingListing \|\| !ready \|\| finished\) return;/);
  assert.match(source('seller-tools.js'), /if \(editingListing\) return initEdit\(\);/);
  assert.match(source('item.html'), /id="listing-owner-menu"[^>]*hidden/);
});
