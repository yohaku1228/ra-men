import { extractHtml, validateSnapshot, normalize, followLinks, staminaPlans, gustoItems } from './extract.mjs';

function json(data, status = 200, request, env) {
  const headers = { 'content-type': 'application/json;charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
  if (request && env?.ALLOWED_ORIGIN && request.headers.get('Origin') === env.ALLOWED_ORIGIN) headers['access-control-allow-origin'] = env.ALLOWED_ORIGIN;
  headers['vary'] = 'Origin';
  return new Response(JSON.stringify(data), { status, headers });
}
async function authorized(request, env) {
  if (!env.ADMIN_KEY) return false;
  const supplied = request.headers.get('Authorization')?.replace(/^Bearer /, '') || new URL(request.url).searchParams.get('key') || '';
  const digest = async value => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  const [a, b] = await Promise.all([digest(supplied), digest(env.ADMIN_KEY)]);
  let diff = 0; for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
export async function readMenus(db) {
  const results = await db.batch([db.prepare('SELECT * FROM stores ORDER BY position'), db.prepare('SELECT * FROM menu_items ORDER BY store_id,position')]);
  return { stores: results[0].results.map(store => ({ ...JSON.parse(store.metadata), id: store.id, name: store.name,
    source: store.official_menu_url || JSON.parse(store.metadata).source, lastCheckedAt: store.last_checked_at,
    lastAttemptAt: store.last_attempt_at, refreshError: store.last_error,
    items: results[1].results.filter(item => item.store_id === store.id).map(item => ({ ...JSON.parse(item.metadata), id: item.id, name: item.name, price: item.price, category: item.category })) })), fetchedAt: new Date().toISOString() };
}
async function getHtml(url) {
  const response = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'FamilyMenu/1.0 (weekly price check)', 'Accept': 'text/html' }, signal: AbortSignal.timeout(15000), cf: { cacheTtl: 0 } });
  if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) throw Error(`公式ページ取得失敗 HTTP ${response.status}`);
  if (new URL(response.url || url).hostname !== new URL(url).hostname) throw Error('公式サイト外への転送のため保持');
  const reader = response.body.getReader(); const parts = []; let size = 0;
  try { for (;;) { const { value, done } = await reader.read(); if (done) break; size += value.byteLength; if (size > 1500000) throw Error('取得容量上限を超えたため保持'); parts.push(value); } } finally { await reader.cancel(); }
  const bytes = new Uint8Array(size); let offset = 0; for (const p of parts) { bytes.set(p, offset); offset += p.length; }
  const charset = response.headers.get('content-type')?.match(/charset=([^; ]+)/i)?.[1] || (new TextDecoder().decode(bytes.slice(0, 3000)).match(/charset=["']?([a-z0-9_-]+)/i)?.[1]) || 'utf-8';
  return new TextDecoder(charset).decode(bytes);
}
export async function updateStore(env, store, runId) {
  const now = new Date().toISOString(); let status = 'failed', count = 0, message = '';
  try {
    if (!store.refresh_enabled || !store.official_menu_url) throw Error('公式メニューURL未確認。紹介記事の参考価格を保持しています。');
    const html = await getHtml(store.official_menu_url);
    if (store.id === 'stamina') {
      const plans = await staminaPlans(html);
      if (!plans) throw Error('食べ放題の6プラン・年齢別料金をすべて取得できないため保持');
      const metadata = { ...JSON.parse(store.metadata), plans };
      await env.DB.batch([env.DB.prepare('UPDATE stores SET metadata=?,last_checked_at=?,last_attempt_at=?,last_error=NULL WHERE id=?').bind(JSON.stringify(metadata), now, now, store.id),
        env.DB.prepare('INSERT OR REPLACE INTO refresh_results (run_id,store_id,status,item_count,message,checked_at) VALUES (?,?,?,?,?,?)').bind(runId, store.id, 'success', 6, '天童店の食べ放題6プランを更新', now)]);
      return { store: store.id, status: 'success', count: 6, message: '天童店の食べ放題6プランを更新' };
    }
    const first = await extractHtml(html, store.id, store.official_menu_url);
    if (store.id === 'gusto') {
      const response = await fetch('https://www.skylark.co.jp/gusto/menu/json/menu_detail.json', { signal: AbortSignal.timeout(15000), cf: { cacheTtl: 0 } });
      if (!response.ok) throw Error('公式メニューデータを取得できませんでした');
      const text = await response.text(); if (text.length > 1500000) throw Error('公式データの取得容量上限');
      first.items = gustoItems(JSON.parse(text), 'https://www.skylark.co.jp/gusto/menu/');
    }
    const rows = [...first.items];
    for (const link of followLinks(store.id, first.links, store.official_menu_url)) {
      const next = await extractHtml(await getHtml(link), store.id, link); rows.push(...next.items);
    }
    const old = (await env.DB.prepare('SELECT * FROM menu_items WHERE store_id=? ORDER BY position').bind(store.id).all()).results;
    const checked = validateSnapshot(old, rows);
    if (!checked.ok) throw Error(first.reason || checked.reason);
    const oldMap = new Map(old.map(row => [normalize(row.name), row]));
    const statements = [env.DB.prepare('DELETE FROM menu_items WHERE store_id=?').bind(store.id)];
    let position = 0;
    for (const row of checked.rows) {
      const previous = oldMap.get(normalize(row.name));
      const id = previous?.id || store.id + '-' + [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalize(row.name))))].map(n => n.toString(16).padStart(2, '0')).join('').slice(0, 20);
      const metadata = { ...(previous ? JSON.parse(previous.metadata) : {}), name: row.name, price: row.price, category: previous?.category || row.category || 'メニュー', image: row.image || (previous ? JSON.parse(previous.metadata).image : undefined), imageSource: row.sourceUrl, note: '公式掲載の税込価格。店舗・期間による違いは公式サイトでご確認ください。' };
      statements.push(env.DB.prepare('INSERT INTO menu_items (id,store_id,name,price,category,position,metadata,last_checked_at) VALUES (?,?,?,?,?,?,?,?)').bind(id, store.id, row.name, row.price, metadata.category, position++, JSON.stringify(metadata), now));
    }
    statements.push(env.DB.prepare('UPDATE stores SET last_checked_at=?,last_attempt_at=?,last_error=NULL WHERE id=?').bind(now, now, store.id));
    await env.DB.batch(statements);
    status = 'success'; count = checked.rows.length; message = '公式HTMLの税込価格を更新';
  } catch (error) {
    message = String(error.message || error).slice(0, 500);
    await env.DB.prepare('UPDATE stores SET last_attempt_at=?,last_error=? WHERE id=?').bind(now, message, store.id).run();
  }
  await env.DB.prepare('INSERT OR REPLACE INTO refresh_results (run_id,store_id,status,item_count,message,checked_at) VALUES (?,?,?,?,?,?)').bind(runId, store.id, status, count, message, now).run();
  console.log(JSON.stringify({ runId, store: store.id, status, count, message }));
  return { store: store.id, status, count, message };
}
export async function refreshAll(env, trigger = 'manual', storeId) {
  const token = crypto.randomUUID(), now = Date.now();
  const claim = await env.DB.prepare('INSERT INTO refresh_lock (id,token,expires_at) VALUES (1,?,?) ON CONFLICT(id) DO UPDATE SET token=excluded.token,expires_at=excluded.expires_at WHERE refresh_lock.expires_at < ? RETURNING token').bind(token, now + 900000, now).first();
  if (!claim) return { busy: true };
  await env.DB.prepare('INSERT INTO refresh_runs (id,started_at,trigger_type) VALUES (?,?,?)').bind(token, new Date().toISOString(), trigger).run();
  try {
    const stores = (await env.DB.prepare(storeId ? 'SELECT * FROM stores WHERE id=? ORDER BY position' : 'SELECT * FROM stores ORDER BY position').bind(...(storeId ? [storeId] : [])).all()).results;
    const results = [];
    for (const store of stores) results.push(await updateStore(env, store, token));
    const ok = results.filter(row => row.status === 'success').length;
    await env.DB.batch([env.DB.prepare('UPDATE refresh_runs SET finished_at=?,status=?,success_count=?,failure_count=? WHERE id=?').bind(new Date().toISOString(), ok === results.length ? 'success' : ok ? 'partial' : 'failed', ok, results.length - ok, token),
      env.DB.prepare('DELETE FROM refresh_runs WHERE id IN (SELECT id FROM refresh_runs ORDER BY started_at DESC LIMIT -1 OFFSET 100) AND id NOT IN (SELECT run_id FROM refresh_results)'),
      env.DB.prepare('DELETE FROM refresh_results WHERE checked_at < ?').bind(new Date(now - 90 * 86400000).toISOString())]);
    return { runId: token, results };
  } catch (error) {
    await env.DB.prepare("UPDATE refresh_runs SET finished_at=?,status='failed' WHERE id=?").bind(new Date().toISOString(), token).run();
    throw error;
  } finally { await env.DB.prepare('DELETE FROM refresh_lock WHERE id=1 AND token=?').bind(token).run(); }
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (request.method === 'OPTIONS') {
        if (request.headers.get('Origin') !== env.ALLOWED_ORIGIN) return new Response(null, { status: 403 });
        return new Response(null, { status: 204, headers: { 'access-control-allow-origin': env.ALLOWED_ORIGIN, 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'Content-Type, Authorization', 'vary': 'Origin' } });
      }
      if (url.pathname === '/api/menus' && request.method === 'GET') return json(await readMenus(env.DB), 200, request, env);
      if (url.pathname.startsWith('/api/admin/')) {
        if (!await authorized(request, env)) return json({ error: '管理用の合言葉が違います。' }, 401);
        if (url.pathname === '/api/admin/status' && request.method === 'GET') return json({ runs: (await env.DB.prepare('SELECT * FROM refresh_runs ORDER BY started_at DESC LIMIT 10').all()).results, results: (await env.DB.prepare('SELECT * FROM refresh_results ORDER BY checked_at DESC LIMIT 39').all()).results });
        if (url.pathname === '/api/admin/refresh' && ['GET', 'POST'].includes(request.method)) {
          const id = url.searchParams.get('store');
          if (id && !/^[a-z0-9-]{1,50}$/.test(id)) return json({ error: '店舗IDが不正です。' }, 400);
          const result = await refreshAll(env, 'manual', id);
          return json(result, result.busy ? 409 : 200);
        }
      }
      return json({ error: 'Not found' }, 404);
    } catch { return json({ error: '取得・更新に失敗しました。既存データは店舗ごとの処理単位で保持されます。' }, 503); }
  },
  async scheduled(controller, env, ctx) { ctx.waitUntil(refreshAll(env, 'cron')); }
};
