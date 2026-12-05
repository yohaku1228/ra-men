export const normalize = value => String(value).normalize('NFKC').replace(/[\s〜～~・･]/g, '').trim();
const clean = value => String(value).normalize('NFKC').replace(/\s+/g, ' ').trim();
export function taxPrice(value, alreadyTaxed = false) {
  const s = clean(value);
  if (/[〜～~]|より|から/.test(s)) return null;
  const match = s.match(/税込(?:み)?\s*[¥￥]?\s*([\d,]+)\s*円?/) ||
    (alreadyTaxed ? s.match(/[¥￥]?\s*([\d,]+)\s*(?:円|(?=\s*[（(]税込)|$)/) : null);
  const n = match ? Number(match[1].replaceAll(',', '')) : NaN;
  return Number.isSafeInteger(n) && n >= 0 && n <= 100000 ? n : null;
}
const adapters = {
 kourakuen: { card: '.c-menuListItem', name: '.c-menuListTitle', price: '.c-menuListPriceWrap', taxed: true },
 saize: { card: 'li.wp-block-post', name: '.item_name', price: '.price', taxed: false },
 cocos: { card: '.type_menu_list li', name: '.name', price: '.tax_in', taxed: false },
 hama: { card: '.men-products-item', name: '.men-products-item__text', price: '.men-products-item__text', combined: true },
 marugen: { card: '.menu-item', name: '.menu-item-ttl', price: '.menu-item-price' },
 yamaoka: { card: '.content', name: 'dt.name', price: 'dd.price', taxed: true },
 suisya: { card: '.rmp-card', name: 'h3', price: '.rmp-price', taxed: true },
};
export async function extractHtml(html, storeId, sourceUrl) {
  const config = adapters[storeId];
  const links = [];
  let current = null;
  const records = [];
  let rewriter = new HTMLRewriter().on('a[href]', { element(e) {
    try { const url = new URL(e.getAttribute('href'), sourceUrl); if (url.origin === new URL(sourceUrl).origin) links.push(url.href.split('#')[0]); } catch {}
  }});
  if (!config) return { items: [], links: [], reason: '税込価格を確実に抽出できるHTML構造がありません。元データを保持します。' };
  rewriter = rewriter.on(config.card, { element(e) {
    const row = { name: '', priceText: '', image: '', sourceUrl };
    current = row;
    e.onEndTag(() => { records.push(row); if (current === row) current = null; });
  }}).on(config.card + ' ' + config.name, { text(t) { if (current) current.name += t.text; }, element(e) { e.onEndTag(() => { if (current) current.name += ' '; }); } })
    .on(config.card + ' ' + config.price, { text(t) { if (current) current.priceText += t.text; } })
    .on(config.card + ' img', { element(e) { if (current && !current.image) { try { current.image = new URL(e.getAttribute('data-src') || e.getAttribute('src') || '', sourceUrl).href; } catch {} } } });
  await rewriter.transform(new Response(html, { headers: { 'content-type': 'text/html;charset=utf-8' } })).arrayBuffer();
  const items = [];
  for (const row of records) {
    let name = clean(row.name);
    if (config.combined) name = name.replace(/\s*[\d,]+\s*円\s*[（(]?税込.*$/, '').trim();
    const price = taxPrice(row.priceText, config.taxed);
    if (name && name.length <= 150 && price !== null) items.push({ name, price, image: row.image, sourceUrl });
  }
  return { items, links: [...new Set(links)] };
}
export function validateSnapshot(oldItems, incoming) {
  const map = new Map(), conflicts = new Set();
  for (const row of incoming) {
    const key = normalize(row.name);
    if (!key || !Number.isSafeInteger(row.price) || row.price < 0 || row.price > 100000) continue;
    if (map.has(key) && map.get(key).price !== row.price) conflicts.add(key);
    else map.set(key, row);
  }
  for (const key of conflicts) map.delete(key);
  const rows = [...map.values()];
  const priced = oldItems.filter(row => row.price !== null);
  const overlap = priced.filter(row => map.has(normalize(row.name)));
  if (rows.length < Math.max(5, Math.ceil(priced.length * .65))) return { ok: false, reason: `取得件数不足：${rows.length}件 / 現在${priced.length}件` };
  if (priced.length && overlap.length < Math.ceil(priced.length * .5)) return { ok: false, reason: '既存メニューとの一致が半数未満。税込・店舗・サイズの取り違えを防ぐため保持します。' };
  const abnormal = overlap.some(row => row.price > 0 && (map.get(normalize(row.name)).price / row.price < .6 || map.get(normalize(row.name)).price / row.price > 1.5));
  if (abnormal) return { ok: false, reason: '価格の大幅な変化を検出。既存データを保持します。' };
  return { ok: true, rows };
}
export function followLinks(storeId, links, root) {
  const patterns = {
    cocos: /\/menu\/(?:grand\/[a-z]+\/?|kids\/)$/,
    marugen: /\/menu\/(?:ramen|side|set|kids|drink)\/?$/,
    yamaoka: /\/menus\/yamaokaya\/(?:regular|side|topping|set|std|limited)\/?$/,
  };
  const pattern = patterns[storeId];
  return pattern ? links.filter(link => link !== root && pattern.test(new URL(link).pathname)).slice(0, 15) : [];
}

export async function staminaPlans(html) {
  const rows = [], alcohol = []; let current = null, time = '', col = 0, age = '', table = null;
  const rewriter = new HTMLRewriter()
    .on('.plan_category', { element(e) { time = e.getAttribute('data-time'); } })
    .on('.price_table tbody tr', { element() { age = ''; col = 0; } })
    .on('.price_table tbody tr .age_category', { text(t) { age += t.text; } })
    .on('.price_table tbody tr .price_excl_tax', { element(e) {
      const kind = /65/.test(age) ? 'senior' : /小学生/.test(age) ? 'child' : /大人/.test(age) ? 'adult' : null;
      const column = col++;
      if (!kind) return;
      for (const duration of [90,120]) {
        const value = e.getAttribute((time === 'dinner' ? 'data-d_plan1_' : 'data-plan1_') + duration);
        if (value === null || !/^\d+$/.test(value)) continue;
        const key = time === 'dinner' ? `ディナー · ${duration}分` : `${column === 0 ? '平日' : '土日祝'}ランチ · ${duration}分`;
        let plan = rows.find(row => row.name === key); if (!plan) { plan = { name: key }; rows.push(plan); }
        plan[kind] = Math.round(Number(value) * 1.1);
      }
    } })
    .on('.alcohol__tab', { element(e) { table = { title: '', rows: [] }; const captured = table; e.onEndTag(() => alcohol.push(captured)); } })
    .on('.alcohol__tab th', { text(t) { if (table) table.title += t.text; } })
    .on('.alcohol__tab tr', { element(e) { current = { duration: '', price: '' }; const row = current; e.onEndTag(() => { if (table) table.rows.push(row); }); } })
    .on('.alcohol__time_txt', { text(t) { if (current) current.duration += t.text; } })
    .on('.alcohol__tab .tax__txt__tab', { text(t) { if (current) current.price += t.text; } });
  await rewriter.transform(new Response(html)).arrayBuffer();
  for (const plan of rows) {
    const table = alcohol.find(row => clean(row.title).includes(plan.name.split(' · ')[0]));
    const duration = plan.name.includes('90分') ? '90' : '120';
    plan.alcohol = taxPrice(table?.rows.find(row => row.duration.includes(duration))?.price ?? '');
  }
  return rows.length === 6 && rows.every(row => ['adult','senior','child','alcohol'].every(key => Number.isSafeInteger(row[key]) && row[key] > 0)) ? rows : null;
}

export function gustoItems(data, sourceUrl) {
  if (!Array.isArray(data?.list)) return [];
  return data.list.flatMap(row => (row.valiation ?? []).flatMap(variant => {
    const price = taxPrice(String(variant.money ?? '').replace(/<[^>]+>/g, ''));
    const name = clean(row.menu_name ?? '') + (variant.name ? ' ' + clean(variant.name) : '');
    return price !== null && name ? [{ name, price, sourceUrl, image: row.menu_image ? new URL(row.menu_image, sourceUrl).href : '', category: clean(row.category_name || 'メニュー') }] : [];
  }));
}
