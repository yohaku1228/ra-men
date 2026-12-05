import fs from 'node:fs';
const id = process.argv[2];
if (!/^[a-f0-9-]{36}$/.test(id || '')) throw Error('Invalid D1 ID');
const file = new URL('../worker/wrangler.toml', import.meta.url);
const original = fs.readFileSync(file, 'utf8');
const updated = original.replace(/\n\[\[d1_databases\]\][\s\S]*?(?=\n\[|$)/g, '');
fs.writeFileSync(file, updated.trimEnd() + `\n\n[[d1_databases]]\nbinding = "DB"\ndatabase_name = "family-menu-db"\ndatabase_id = "${id}"\n`);
console.log('D1 binding configured.');
