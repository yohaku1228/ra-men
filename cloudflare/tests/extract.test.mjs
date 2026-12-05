import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { taxPrice, validateSnapshot, gustoItems } from '../worker/extract.mjs';

test('tax-inclusive price is selected, ranges and unmarked tax excluded prices rejected', () => {
 assert.equal(taxPrice('720円（税込792円）'),792);
 assert.equal(taxPrice('¥690（税込み）',true),690);
 assert.equal(taxPrice('291円〜（税込320円〜）'),null);
 assert.equal(taxPrice('720円（税抜）'),null);
 assert.equal(taxPrice('100円（税込110円）'),110);
});
test('empty, partial, ambiguous and abnormal snapshots cannot replace the catalog',()=>{
 const old=Array.from({length:10},(_,i)=>({name:'料理'+i,price:1000}));
 assert.equal(validateSnapshot(old,[]).ok,false);
 assert.equal(validateSnapshot(old,old.slice(0,3)).ok,false);
 assert.equal(validateSnapshot(old,old.map(x=>({...x,price:100}))).ok,false);
 assert.equal(validateSnapshot(old,[...old,...old.map(x=>({...x,price:999}))]).ok,false);
 assert.equal(validateSnapshot(old,old.map(x=>({...x,price:1100}))).ok,true);
});
test('real official HTML fixtures use Workers native HTMLRewriter',async()=>{
 const mf=new Miniflare({modules:true,scriptPath:'tests/extract-worker.mjs',modulesRoot:'.',compatibilityDate:'2026-05-01'});
 try {
  const seed=JSON.parse(await readFile('seed-data.json','utf8'));
  const results=[];
  for(const id of ['kourakuen','saize','hama','marugen','yamaoka','suisya','cocos']){
   const file=id==='cocos'?'cocos-hamburg':id;
   const html=await readFile('tests/fixtures/'+file+'.html','utf8');
   const response=await mf.dispatchFetch('https://test/',{method:'POST',body:JSON.stringify({html,id,url:seed.find(s=>s.id===id).source})});
   assert.equal(response.status,200);const body=await response.json();
   assert.ok(body.items.length>0||id==='saize','no parsed cards: '+id);
   assert.ok(body.items.every(item=>Number.isSafeInteger(item.price)));
   results.push({id,count:body.items.length,safe:validateSnapshot(seed.find(s=>s.id===id).items,body.items).ok});
  }
  console.log('Official fixture results:',results);
 } finally {await mf.dispose()}
});

test('official Gusto JSON selects inclusive prices and rejects price ranges',async()=>{const data=JSON.parse(await readFile('tests/fixtures/gusto-menu.json','utf8'));const rows=gustoItems(data,'https://www.skylark.co.jp/gusto/menu/');assert.ok(rows.length>60);assert.equal(rows[0].price,1429)})
test('Stamina Tendo six age-specific plans are all required',async()=>{const mf=new Miniflare({modules:true,scriptPath:'tests/extract-worker.mjs',modulesRoot:'.',compatibilityDate:'2026-05-01'});try{const html=await readFile('tests/fixtures/stamina.html','utf8');const response=await mf.dispatchFetch('https://test/',{method:'POST',body:JSON.stringify({id:'stamina',html})});const plans=await response.json();assert.equal(plans.length,6);assert.equal(plans.find(p=>p.name==='平日ランチ · 90分').adult,2178);assert.equal(plans.find(p=>p.name==='ディナー · 120分').alcohol,1738)}finally{await mf.dispose()}})

test('added udon stores parse official size-specific prices',async()=>{const mf=new Miniflare({modules:true,scriptPath:'tests/extract-worker.mjs',modulesRoot:'.',compatibilityDate:'2026-05-01'});try{for(const id of ['marugame','hanamaru']){const html=await readFile('tests/fixtures/'+(id==='hanamaru'?'hanamaru-detail':id)+'.html','utf8');const r=await mf.dispatchFetch('https://test/',{method:'POST',body:JSON.stringify({html,id,url:id==='marugame'?'https://marugame.com/menu/udon/':'https://www.hanamaruudon.com/menu/'})});const j=await r.json();assert.ok(j.items.length>=(id==='hanamaru'?3:20),id);console.log(id,j.items.length, j.items[0].name,j.items[0].price)}}finally{await mf.dispose()}})
