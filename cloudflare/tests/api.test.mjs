import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Miniflare, createFetchMock } from 'miniflare';

test('D1 endpoint, authentication, CORS and failed refresh preserve existing menu and confirmation date',async()=>{
 const mock=createFetchMock();mock.disableNetConnect();
 mock.get('https://official.test').intercept({path:'/menu'}).reply(503,'Maintenance').persist();
 const mf=new Miniflare({modules:true,scriptPath:'worker/index.mjs',modulesRoot:'.',compatibilityDate:'2026-05-01',d1Databases:['DB'],bindings:{ADMIN_KEY:'test-only-key',ALLOWED_ORIGIN:'https://frontend.test'},fetchMock:mock});
 try {
  const db=await mf.getD1Database('DB');
  for(const statement of (await readFile('schema.sql','utf8')).split(';').filter(s=>s.trim()))await db.prepare(statement).run();
  await db.prepare('INSERT INTO stores (id,name,official_menu_url,position,metadata,last_checked_at) VALUES (?,?,?,?,?,?)').bind('kourakuen','テスト店','https://official.test/menu',0,JSON.stringify({id:'kourakuen',name:'テスト店'}),'2026-10-13').run();
  await db.prepare('INSERT INTO menu_items(id,store_id,name,price,category,position,metadata,last_checked_at) VALUES(?,?,?,?,?,?,?,?)').bind('old','kourakuen','以前の料理',700,'麺',0,'{}','2026-10-13').run();
  const unauthorized=await mf.dispatchFetch('https://worker.test/api/admin/refresh');assert.equal(unauthorized.status,401);
  const r=await mf.dispatchFetch('https://worker.test/api/admin/refresh?key=test-only-key',{method:'POST'});assert.equal(r.status,200);assert.equal((await r.json()).results[0].status,'failed');
  const menus=await mf.dispatchFetch('https://worker.test/api/menus',{headers:{Origin:'https://frontend.test'}});assert.equal(menus.headers.get('access-control-allow-origin'),'https://frontend.test');
  const data=await menus.json();assert.equal(data.stores[0].lastCheckedAt,'2026-10-13');assert.equal(data.stores[0].items[0].price,700);assert.match(data.stores[0].refreshError,/503/);
  const blocked=await mf.dispatchFetch('https://worker.test/api/menus',{method:'OPTIONS',headers:{Origin:'https://untrusted.test'}});assert.equal(blocked.status,403);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM refresh_lock').first()).n,0);
 } finally {await mf.dispose()}
});

test('first seed imports all 13 stores once and redeploy never resurrects deleted menus',async()=>{const mf=new Miniflare({modules:true,scriptPath:'worker/index.mjs',modulesRoot:'.',compatibilityDate:'2026-05-01',d1Databases:['DB']});try{const db=await mf.getD1Database('DB');const schema=await readFile('schema.sql','utf8'),seed=await readFile('seed.sql','utf8');for(const sql of schema.split(';').filter(s=>s.trim()))await db.prepare(sql).run();await db.batch(splitSql(seed).map(sql=>db.prepare(sql)));assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM stores').first()).n,13);assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM menu_items').first()).n,1161);await db.prepare("DELETE FROM menu_items WHERE id='kourakuen-0'").run();await db.prepare("UPDATE menu_items SET price=999 WHERE id='kourakuen-1'").run();for(const sql of schema.split(';').filter(s=>s.trim()))await db.prepare(sql).run();await db.batch(splitSql(seed).map(sql=>db.prepare(sql)));assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM menu_items WHERE id='kourakuen-0'").first()).n,0);assert.equal((await db.prepare("SELECT price FROM menu_items WHERE id='kourakuen-1'").first()).price,999)}finally{await mf.dispose()}});

function splitSql(input){const sql=input.replace(/^--[^\n]*$/gm,'');const statements=[];let start=0,quoted=false;for(let i=0;i<sql.length;i++){if(sql[i]==="'")quoted=!quoted;if(sql[i]===';'&&!quoted){const part=sql.slice(start,i).trim();if(part)statements.push(part);start=i+1}}return statements}
