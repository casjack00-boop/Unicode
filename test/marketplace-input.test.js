const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const rules = require('../server/marketplace-input');

function setup(route, rows = [{id: 7}]) {
  const calls = [], handlers = {};
  const gate = () => {};
  const router = {};
  for (const verb of ['get', 'post', 'patch']) router[verb] = (url, ...fns) => { handlers[verb + url] = fns; };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../server/routes', route + '.js'), 'utf8'), {
    require(name) {
      if (name === 'express') return {Router: () => router};
      if (name === '../requireUser') return gate;
      if (name === '../db') return {async query(sql, params) { calls.push({sql, params}); return {rows}; }};
      return require(path.join(__dirname, '../server', name.slice(3)));
    }, console, module: {}
  });
  async function run(key, input = {}) {
    const req = {user: {id: 42}, params: {id: '7'}, body: {}, query: {}, ...input};
    const res = {code: 200, status(n) {this.code = n; return this;}, json(body) {this.body = body; return this;}, setHeader() {}};
    await handlers[key].at(-1)(req, res);
    return res;
  }
  return {calls, handlers, gate, run};
}
const item = {title: '  Desk  ', price: 12.34, category: 'furniture', condition: 'good', description: '', meetingSpot: ''};
const roommate = {title: '  Roommate  ', budget: 0, location: 'either', hasPlace: false, moveIn: '2028-02-29', leaseMonths: '12'};

test('money accepts numeric zero and exact cents but rejects coercion and fractions of a cent', () => {
  for (const value of [null, false, true, '', '12', [], {}, NaN, Infinity, -1, 10001, 1.001]) assert.equal(rules.cents(value, 10000), null);
  assert.equal(rules.cents(0, 10000), 0);
  assert.equal(rules.cents(12.34, 10000), 1234);
  assert.equal(rules.cents(10000, 10000), 1000000);
});
test('calendar dates reject rollover, zero year and nonstrings while accepting leap days', () => {
  for (const value of ['2027-02-29', '2028-04-31', '0000-01-01', '2026-13-01', ['2028-02-29']]) assert.throws(() => rules.calendarDate(value));
  assert.equal(rules.calendarDate('2028-02-29'), '2028-02-29');
  assert.equal(rules.calendarDate(null), null);
});
test('listing and roommate creation and owner mutations retain authentication middleware', () => {
  for (const [route, keys] of [['listings', ['post/', 'get/mine', 'get/:id/copy', 'patch/:id/price', 'patch/:id/status']], ['roommates', ['post/', 'patch/:id/remove']]]) {
    const s = setup(route);
    for (const key of keys) assert.equal(s.handlers[key][0], s.gate);
  }
});
test('listing rejects malformed bodies, invalid prices and malformed or oversized text before SQL', async () => {
  const s = setup('listings');
  for (const body of [null, [], {...item, price: null}, {...item, price: true}, {...item, price: '12'}, {...item, price: 1.001}, {...item, title: {}}, {...item, title: 'x'.repeat(81)}, {...item, description: 'a\0b'}, {...item, category: 'textbooks', author: ['a']}]) {
    assert.equal((await s.run('post/', {body})).code, 400);
  }
  assert.equal(s.calls.length, 0);
});
test('valid listing uses session seller, trimmed text and exact cents, not caller seller ID', async () => {
  const s = setup('listings');
  assert.equal((await s.run('post/', {body: {...item, seller_id: 999}})).code, 201);
  assert.deepEqual(Array.from(s.calls[0].params).slice(0, 7), [42, 'Desk', null, 1234, 'furniture', 'good', null]);
});
test('listing search rejects invalid filters and repeated query parameters before SQL', async () => {
  const s = setup('listings');
  for (const query of [{search:['a','b']}, {search:'x\0'}, {minPrice:'1e3'}, {minPrice:['1','2']}, {maxPrice:'99999999999'}, {minPrice:'30', maxPrice:'10'}, {sort:'bogus'}]) assert.equal((await s.run('get/', {query})).code, 400);
  assert.equal(s.calls.length, 0);
  assert.equal((await s.run('get/', {query: {minPrice:'0', maxPrice:'12.34'}})).code, 200);
  assert.deepEqual(Array.from(s.calls[0].params), [0, 1234]);
});
test('listing IDs outside the positive PostgreSQL integer range or nondecimal fail before SQL', async () => {
  const s = setup('listings');
  for (const id of ['2147483648', '1e2', '0x10', '0', '-1', '1.5']) for (const key of ['get/:id', 'get/:id/copy', 'patch/:id/price', 'patch/:id/status']) assert.equal((await s.run(key, {params:{id}, body:{price:1,status:'sold'}})).code, 400);
  assert.equal(s.calls.length, 0);
});
test('listing copy and price change remain owner scoped', async () => {
  const s = setup('listings', []);
  assert.equal((await s.run('get/:id/copy')).code, 404);
  assert.equal((await s.run('patch/:id/price', {body:{price:0,seller_id:999}})).code, 404);
  assert.match(s.calls[0].sql, /seller_id = \$2/);
  assert.match(s.calls[1].sql, /seller_id = \$3/);
  assert.deepEqual(Array.from(s.calls[0].params), [7,42]);
  assert.deepEqual(Array.from(s.calls[1].params), [0,7,42]);
});
test('roommate posting rejects invalid budget, impossible date, lease, boolean and text before SQL', async () => {
  const s = setup('roommates');
  for (const body of [null, [], {...roommate,budget:null}, {...roommate,budget:'0'}, {...roommate,budget:1.001}, {...roommate,moveIn:'2027-02-29'}, {...roommate,leaseMonths:true}, {...roommate,leaseMonths:'1e1'}, {...roommate,hasPlace:'true'}, {...roommate,about:'x'.repeat(1001)}]) assert.equal((await s.run('post/', {body})).code, 400);
  assert.equal(s.calls.length, 0);
});
test('valid roommate post retains zero budget, string form lease, valid date and session ownership', async () => {
  const s = setup('roommates');
  assert.equal((await s.run('post/', {body:{...roommate,user_id:999}})).code, 201);
  assert.deepEqual(Array.from(s.calls[0].params), [42,'Roommate',0,'2028-02-29',12,'either',false,null]);
});
test('roommate filters reject malformed query data while retaining zero budget', async () => {
  const s = setup('roommates');
  for (const query of [{location:['on_campus']},{location:'bogus'},{maxBudget:'99999999999'},{maxBudget:'1e3'},{maxBudget:['1','2']}]) assert.equal((await s.run('get/', {query})).code,400);
  assert.equal(s.calls.length,0);
  assert.equal((await s.run('get/', {query:{location:'on_campus',maxBudget:'0'}})).code,200);
  assert.deepEqual(Array.from(s.calls[0].params), ['on_campus',0]);
});
test('roommate removal rejects invalid ID and never uses a caller-supplied owner', async () => {
  const s = setup('roommates', []);
  for (const id of ['2147483648','1e2','0']) assert.equal((await s.run('patch/:id/remove',{params:{id}})).code,400);
  assert.equal(s.calls.length,0);
  assert.equal((await s.run('patch/:id/remove',{body:{user_id:999}})).code,404);
  assert.match(s.calls[0].sql,/user_id = \$2/);
  assert.deepEqual(Array.from(s.calls[0].params), [7,42]);
});

test('listing editor read and update are authenticated and owner/active scoped', async () => {
  const s = setup('listings', []);
  for (const key of ['get/:id/edit', 'patch/:id/edit']) {
    assert.equal(s.handlers[key][0], s.gate);
    const res = await s.run(key, {body: {...item, seller_id: 999, status:'sold'}});
    assert.equal(res.code, 404);
  }
  assert.match(s.calls[0].sql, /l\.seller_id = \$2 AND l\.status = 'active'/);
  assert.match(s.calls[1].sql, /WHERE id=\$16 AND seller_id=\$17 AND status='active'/);
  assert.deepEqual(Array.from(s.calls[0].params), [7,42]);
  assert.deepEqual(Array.from(s.calls[1].params).slice(-2), [7,42]);
});
test('listing edit loads metadata and ordered existing photo URLs', async () => {
  const row = {id:7,title:'Desk',photo_urls:['/images/desk.jpg']};
  const s = setup('listings', [row]);
  const res = await s.run('get/:id/edit');
  assert.equal(res.code,200);
  assert.equal(res.body.listing,row);
  assert.match(s.calls[0].sql, /ORDER BY lp\.position LIMIT 3/);
});
test('listing edit shares create validation and rejects invalid IDs before SQL', async () => {
  const s = setup('listings');
  for (const id of ['0','1e2','2147483648']) for (const key of ['get/:id/edit','patch/:id/edit']) {
    assert.equal((await s.run(key,{params:{id},body:item})).code,400);
  }
  for (const body of [null, [], {...item,price:'12'}, {...item,title:''}, {...item,condition:'unknown'}, {...item,dimensions:{width:0,height:3,depth:4,unit:'in'}}]) {
    assert.equal((await s.run('patch/:id/edit',{body})).code,400);
  }
  assert.equal(s.calls.length,0);
});
test('listing edit updates only editable fields on the existing ID and preserves photos and status', async () => {
  const s = setup('listings');
  const res = await s.run('patch/:id/edit',{body:{...item,price:0,condition:'fair',dimensions:{width:30,height:40,depth:50,unit:'cm'},seller_id:999,status:'removed',photos:[]}});
  assert.equal(res.code,200);
  assert.equal(res.body.id,7);
  const {sql,params} = s.calls[0];
  assert.match(sql,/^UPDATE listings SET/);
  const assignment = sql.split('WHERE')[0];
  assert.doesNotMatch(assignment,/seller_id|status|created_at|listing_photos|marketplace_deals/);
  assert.deepEqual(Array.from(params), ['Desk',null,0,'furniture','fair',null,null,null,null,null,null,30,40,50,'cm',7,42]);
});
test('listing editor clears irrelevant textbook and furniture fields when changing category', async () => {
  const s = setup('listings');
  const res = await s.run('patch/:id/edit',{body:{...item,category:'other',author:'Old author',isbn:'invalid',dimensions:{width:1,height:2,depth:3,unit:'in'}}});
  assert.equal(res.code,200);
  assert.deepEqual(Array.from(s.calls[0].params).slice(6,15), Array(9).fill(null));
});
