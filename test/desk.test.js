'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomBytes}=require('node:crypto');
const {createDesk}=require('../lib/desk');
const {Declined,previewProvider}=require('../lib/provider');

const token=()=>randomBytes(32).toString('hex');
const plan={label:'Sample',amount:1,maxPrice:0.1};
const assigned=()=>({phone:'+12025550147',expires:Date.now()+120000,cost:0,ref:null});
function desk(t,extra={}) {
  const value=createDesk({filename:':memory:',secret:token(),
    ceiling:1000,catalog:async()=>[{code:'aa',name:'Example A'},{code:'bb',name:'Example B'}],
    allocate:assigned,...extra});
  t.after(()=>value.close()); return value;
}

test('batch issue creates unique cards without allocating demo results',t=>{
  let calls=0; const d=desk(t,{allocate:()=>{calls++;return assigned();}});
  const cards=d.issue({...plan,amount:11});
  assert.equal(cards.length,11);
  assert.equal(new Set(cards.map(x=>x.code)).size,11);
  assert.equal(calls,0);
  assert.equal(d.inventory().counts.available,11);
  assert.equal(JSON.stringify(d.inventory()).includes(cards[0].code),false);
});

test('same card can only be assigned once and same receipt is replayable',async t=>{
  let calls=0; const d=desk(t,{allocate:async()=>{calls++;return assigned();}});
  const [{code}]=d.issue(plan), owner=token();
  const first=await d.redeem(code,owner);
  assert.equal(first.state,'assigned');
  assert.deepEqual(await d.redeem(code,owner),first);
  await assert.rejects(d.redeem(code,token()),{status:409});
  assert.equal(calls,1);
});

test('an explicit provider decline releases the card but keeps the attempt record',async t=>{
  let calls=0; const d=desk(t,{dailyLimit:1,allocate:async()=>{calls++;throw new Declined('unavailable');}});
  const [{code}]=d.issue(plan), owner=token();
  assert.equal((await d.redeem(code,owner)).state,'declined');
  assert.equal(d.inventory().counts.available,1);
  assert.equal(d.inventory().attempts,1);
  assert.equal(calls,1);
});

test('Flexible selection is checked against the refreshed mock catalog',async t=>{
  const d=desk(t,{catalog:async()=>[{code:'aa',name:'Example A'},{code:'bb',name:'Example B'}]});
  const [{code}]=d.issue({label:'Sample',chooseService:true,amount:1,maxPrice:0.1});
  assert.deepEqual(await d.choices(code),[{code:'aa',name:'Example A'},{code:'bb',name:'Example B'}]);
  const result=await d.redeem(code,token(),'bb');
  assert.equal(result.label,'Sample · Example B');
});

test('preview provider only returns a reserved fictional number',async()=>{
  const value=await previewProvider();
  assert.match(value.phone,/^\+120255501\d\d$/);
  assert.equal(value.cost,0);
  assert.ok(value.expires>Date.now());
});
