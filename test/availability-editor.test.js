const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = name => fs.readFileSync(path.join(__dirname, '../public', name), 'utf8');
const slot = (day,start='09:00',end='17:00') => ({day,start,end});
async function setup(availability=[], options={}) {
  const nodes = new Map(), writes=[];
  let pending, fail=options.fail;
  class Node {
    constructor(tag='div'){this.tag=tag;this.children=[];this.listeners={};this.attrs={};this.value='';this.checked=false;this.disabled=false;this.hidden=false;this.classList={toggle(){}};}
    set id(value){nodes.set(value,this);}
    setAttribute(k,v){this.attrs[k]=v;}
    addEventListener(k,f){this.listeners[k]=f;}
    append(...children){this.children.push(...children);}
    replaceChildren(){this.children=[];}
    focus(){this.focused=true;}
    fire(k){return this.listeners[k]?.({currentTarget:this,preventDefault(){}});}
  }
  const $=id=>{if(!nodes.has(id))nodes.set(id,new Node());return nodes.get(id);};
  $('tx-filter').value='open';
  $('tx-availability-save').disabled=true;
  $('tx-availability-mode').disabled=true;
  const response=(data,ok=true)=>({ok,status:ok?200:503,json:async()=>data});
  vm.runInNewContext(source('transactions.js'),{
    document:{getElementById:$,createElement:tag=>new Node(tag),referrer:''},
    location:{origin:'http://localhost:3001',search:''},URL,URLSearchParams,
    fetch:async(url,opts)=>{
      if(url==='/api/transactions')return response({deals:[],user_id:1});
      assert.equal(url,'/api/transactions/availability');
      if(opts.method==='GET')return options.loadFail?response({error:'Unavailable'},false):response({availability});
      assert.equal(opts.method,'PUT');writes.push(JSON.parse(opts.body).availability);
      if(options.hold)await new Promise(resolve=>{pending=resolve;});
      if(fail){fail=false;return response({error:'Try again'},false);}
      return response({availability:writes.at(-1)});
    }
  });
  await new Promise(resolve=>setImmediate(resolve));
  const days=$('tx-availability-weekdays').children;
  return {$,days,writes,select:day=>days.find(n=>n.attrs['aria-label']===day).fire('click'),
    times:(from,until)=>{$('tx-availability-from').value=from;$('tx-availability-until').value=until;},
    mode:()=>$('tx-availability-mode').fire('click'),save:()=>$('tx-availability-form').fire('submit'),release:()=>pending()};
}
test('quick setup is the default and weekdays appear Monday to Sunday with accessible selection states',async()=>{
  const html=source('transactions.html');
  assert.match(html,/id="tx-availability-form" novalidate/);
  assert.match(html,/id="tx-availability-mode" type="button" aria-expanded="false" aria-controls="tx-availability-days" disabled/);
  assert.match(html,/id="tx-availability-days" hidden/);
  const f=await setup([slot(1),slot(5)]);
  assert.deepEqual(f.days.map(b=>b.textContent),['Mon','Tue','Wed','Thu','Fri','Sat','Sun']);
  assert.deepEqual(f.days.map(b=>b.attrs['aria-pressed']),['true','false','false','false','true','false','false']);
  assert.equal(f.$('tx-availability-quick').hidden,false);
  assert.equal(f.$('tx-availability-from').value,'09:00');
});
test('quick setup saves the same range for selected days, deselection removes a day and all deselected clears availability',async()=>{
  const f=await setup([slot(1)]);f.select('Monday');f.select('Tuesday');f.select('Friday');f.times('10:30','14:45');
  await f.save();assert.deepEqual(f.writes[0],[slot(2,'10:30','14:45'),slot(5,'10:30','14:45')]);
  f.select('Tuesday');f.select('Friday');await f.save();assert.deepEqual(f.writes[1],[]);
});
test('mixed existing ranges are preserved without explicit common times; newly selected mixed day requires hours',async()=>{
  const existing=[slot(1,'08:00','12:00'),slot(3,'13:00','18:00')];const f=await setup(existing);
  assert.equal(f.$('tx-availability-from').value,'');assert.equal(f.$('tx-availability-until').value,'');
  await f.save();assert.deepEqual(f.writes,[existing]);
  f.select('Friday');await f.save();assert.equal(f.writes.length,1);
  f.times('10:00','15:00');await f.save();assert.deepEqual(f.writes[1],[1,3,5].map(d=>slot(d,'10:00','15:00')));
});
test('advanced editor retains different hours, reflects quick selections and round trips without losing edits',async()=>{
  const f=await setup([slot(1)]);f.select('Tuesday');f.times('11:00','14:00');f.mode();
  assert.equal(f.$('tx-availability-quick').hidden,true);assert.equal(f.$('tx-availability-days').hidden,false);
  assert.equal(f.$('tx-availability-mode').attrs['aria-expanded'],'true');
  assert.equal(f.$('available-start-2').value,'11:00');
  f.$('available-start-2').value='12:00';f.$('available-end-2').value='16:00';
  f.mode();assert.equal(f.$('tx-availability-from').value,'');
  await f.save();assert.deepEqual(f.writes[0],[slot(1,'11:00','14:00'),slot(2,'12:00','16:00')]);
});
test('invalid quick or advanced ranges never reach the API, including blank and overnight times',async()=>{
  const f=await setup([slot(1)]);
  for(const [start,end] of [['',''],['','10:00'],['22:00','01:00'],['10:00','10:00']]){f.times(start,end);await f.save();}
  assert.equal(f.writes.length,0);f.times('','');f.mode();f.$('available-end-1').value='';await f.save();
  assert.equal(f.writes.length,0);assert.match(f.$('tx-availability-status').textContent,/Monday/);
});
test('save prevents duplicate submissions, locks editor controls and permits retry after API failure',async()=>{
  const f=await setup([slot(1)],{hold:true,fail:true});const first=f.save();
  assert.equal(f.$('tx-availability-save').disabled,true);assert.equal(f.$('tx-availability-from').disabled,true);
  assert.equal(f.days[0].disabled,true);await f.save();assert.equal(f.writes.length,1);f.release();await first;
  assert.equal(f.$('tx-availability-status').textContent,'Try again');assert.equal(f.$('tx-availability-save').disabled,false);
  const second=f.save();f.release();await second;assert.equal(f.writes.length,2);assert.equal(f.$('tx-availability-status').textContent,'Weekly availability saved.');
});
test('failed availability load leaves the editor disabled and cannot erase stored availability',async()=>{
  const f=await setup([],{loadFail:true});assert.equal(f.$('tx-availability-save').disabled,true);
  await f.save();assert.equal(f.writes.length,0);assert.equal(f.$('tx-availability-status').textContent,'Unavailable');
});
