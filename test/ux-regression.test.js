const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = name => fs.readFileSync(path.join(__dirname, '../public', name), 'utf8');
const response = (status, data) => ({status, ok: status >= 200 && status < 300, json: async () => data});
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return {promise, resolve}; };
function element() {
  return {value:'', hidden:false, attrs:{}, events:{}, children:[], validity:{}, dataset:{},
    setAttribute(k,v){this.attrs[k]=v;}, addEventListener(k,fn){this.events[k]=fn;},
    replaceChildren(...children){this.children=children;}, appendChild(child){this.children.push(child);},
    append(...children){this.children.push(...children);}, focus(){this.focused=true;},
    querySelectorAll(){return [];}, querySelector(){return null;}};
}
function fixture(file, fetch, window = {}, transform = s=>s) {
  const nodes = new Map(), listeners = {};
  const get = id => { if (!nodes.has(id)) nodes.set(id, element()); return nodes.get(id); };
  window.addEventListener = (name, fn) => { (listeners[name] ||= []).push(fn); };
  const document = {getElementById:get, querySelectorAll:()=>[], querySelector:()=>null,
    createElement:element, createTextNode:text=>({textContent:text}), addEventListener(){}};
  const context = vm.createContext({window, document, fetch, URLSearchParams, encodeURIComponent,
    AbortController, clearTimeout, setTimeout, console});
  vm.runInContext(transform(source(file)), context);
  return {get, context, window, listeners, document};
}
function browse(fetch) {
  return fixture('browse.js', fetch, {}, s=>s.replace(/\nloadFilterOptions\(\);\s*\nloadListings\(\);/, ''));
}
test('invalid prices are labelled and never reach the listing endpoint; blank and zero are accepted', async () => {
  const calls = [];
  const f = browse(async url=>{calls.push(url); return response(200,[]);});
  for (const [min,max] of [['-1',''],['1.001',''],['1e2',''],['10001',''],['50','20']]) {
    f.get('minPrice').value=min; f.get('maxPrice').value=max;
    await f.context.loadListings();
    assert.equal(f.get('price-error').hidden,false);
    assert.equal(f.get('minPrice').attrs['aria-invalid'],'true');
    assert.equal(f.get('listingResults').attrs['aria-busy'],'false');
  }
  f.get('minPrice').value=''; f.get('minPrice').validity.badInput=true;
  await f.context.loadListings(); assert.equal(calls.length,0);
  f.get('minPrice').validity.badInput=false; f.get('minPrice').value='0'; f.get('maxPrice').value='';
  await f.context.loadListings(); assert.equal(calls.length,1); assert.match(calls[0],/minPrice=0/);
  assert.equal(f.get('price-error').hidden,true); assert.equal(f.get('minPrice').attrs['aria-invalid'],'false');
  assert.equal(f.get('resultCount').textContent,'0 results');
});
test('failed search distinguishes failure from empty results and retry retains filters', async () => {
  const calls=[]; const f=browse(async url=>{calls.push(url); return calls.length===1?response(503,{}):response(200,[]);});
  f.get('searchInput').value='Desk'; f.get('maxPrice').value='50';
  await f.context.loadListings();
  assert.equal(f.get('resultCount').textContent,'Search unavailable');
  assert.equal(f.get('retryListings').hidden,false); assert.equal(f.get('errorMessage').hidden,false);
  f.get('retryListings').events.click(); await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls[0],calls[1]); assert.equal(f.get('retryListings').hidden,true);
  assert.equal(f.get('resultCount').textContent,'0 results'); assert.equal(f.get('searchInput').focused,true);
});
test('superseded searches are aborted and late responses cannot replace the current results', async () => {
  const first=deferred(); let signal; let calls=0;
  const f=browse(async (_,options)=>{if (++calls===1){signal=options.signal;return first.promise;}return response(200,[]);});
  const older=f.context.loadListings(); f.get('searchInput').value='new';
  await f.context.loadListings(); assert.equal(signal.aborted,true);
  first.resolve(response(503,{})); await older;
  assert.equal(f.get('resultCount').textContent,'0 results'); assert.equal(f.get('errorMessage').hidden,true);
  assert.equal(f.get('listingResults').attrs['aria-busy'],'false');
});
test('session hint shares one request, caches a confirmed guest and refreshes on restored page', async () => {
  let calls=0; const gate=deferred(); const f=fixture('session-hint.js',async ()=>++calls===1?gate.promise:response(200,{user:{id:7}}));
  const a=f.window.UniMarketSession.read(), b=f.window.UniMarketSession.read(); assert.equal(a,b);
  gate.resolve(response(401,{})); assert.equal((await a).guest,true);
  assert.equal((await f.window.UniMarketSession.read()).guest,true); assert.equal(calls,1);
  f.listeners.pageshow[0]({persisted:true}); assert.equal((await f.window.UniMarketSession.read()).user.id,7); assert.equal(calls,2);
  f.window.UniMarketSession.noteGuest(); assert.equal((await f.window.UniMarketSession.read()).guest,true); assert.equal(calls,2);
});
test('network or server failure is not cached as an anonymous session', async () => {
  let calls=0; const f=fixture('session-hint.js',async ()=>{if(++calls===1)throw Error('network');return response(200,{user:{id:8}});});
  assert.equal((await f.window.UniMarketSession.read()).guest,false);
  assert.equal((await f.window.UniMarketSession.read()).user.id,8); assert.equal(calls,2);
});
test('guest discovery skips private reads and writes, but hearts offer a login link', async () => {
  const calls=[]; const window={UniMarketSession:{read:async()=>({guest:true})}};
  const f=fixture('discovery.js',async url=>{calls.push(url);throw Error('Unexpected request');},window,
    s=>s.slice(0,s.indexOf('  window.UniMarketDiscovery ='))+'window.testInitItem=initItem;window.testBrowse=initBrowse;window.testRecommendations=showPersonalRecommendations;\n})();');
  const heart=element(); f.window.testBrowse([{listing:{id:4,title:'Desk'},button:heart}]);
  await f.window.testRecommendations(true); await new Promise(resolve=>setImmediate(resolve));
  assert.equal(heart.disabled,false); await heart.events.click();
  assert.equal(f.get('browse-save-status').children[1].href,'/login.html');
  await f.window.testInitItem({id:4,title:'Desk'}); assert.equal(calls.length,0);
});
test('rating form blocks concurrent submissions and unlocks for retry after failure', async () => {
  const pending=deferred(); let calls=0;
  const f=fixture('item.js',async()=>{calls++;return pending.promise;},{},s=>s.replace(/\bloadListing\(\);\s*$/,'')+'\nratingSellerId=7;pickedStars=4;');
  const form=f.get('rate-form'), controls=[element(),element()]; form.querySelectorAll=()=>controls;
  const event={preventDefault(){},currentTarget:form};
  const a=form.events.submit(event); await form.events.submit(event);
  assert.equal(calls,1); assert.equal(form.attrs['aria-busy'],'true'); assert.ok(controls.every(x=>x.disabled));
  pending.resolve(response(503,{error:'Try again'})); await a;
  assert.equal(form.attrs['aria-busy'],'false'); assert.ok(controls.every(x=>!x.disabled));
  assert.equal(f.get('rate-message').textContent,'Try again');
});
test('listing not found and transient error have distinct messages and retry affordance', async () => {
  for (const status of [404,503]) {
    const f=fixture('item.js',async()=>response(status,{}),{},s=>s.replace(/\bloadListing\(\);\s*$/,''));
    f.context.location={search:'?id=7'}; f.get('status').classList={add(){}};
    await f.context.loadListing();
    assert.equal(f.get('status').textContent,status===404?'Listing not found.':'Unable to load this listing. Please try again.');
    assert.equal(f.get('status').children.some(c=>c.textContent==='Retry loading listing'),status===503);
  }
});
test('notification polling stops after confirmed guest response and resumes on restored page', async () => {
  const listeners = {}, docListeners = {}; let interval, calls=0;
  const link=element(), badge=element(); link.querySelector=()=>badge;
  const document={getElementById:()=>null,querySelectorAll:()=>[link],hidden:false,
    addEventListener:(name,fn)=>{docListeners[name]=fn;}};
  const window={addEventListener:(name,fn)=>{listeners[name]=fn;}};
  const context=vm.createContext({document,window,setInterval:fn=>{interval=fn;},fetch:async()=>{
    calls++;return calls===1?response(401,{}):response(200,{unread:2});
  }});
  vm.runInContext(source('notifications.js'),context);
  await new Promise(resolve=>setImmediate(resolve));
  await interval(); await docListeners.visibilitychange();
  assert.equal(calls,1); assert.equal(link.hidden,true);
  listeners.pageshow({persisted:true}); await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls,2); assert.equal(link.hidden,false); assert.equal(badge.textContent,'2');
});
