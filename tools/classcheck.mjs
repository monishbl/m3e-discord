// Broken-selector report: does every Discord class the theme names still exist?
//   node tools/classcheck.mjs [--json file]
// Reads Discord's public web stylesheets (no account, no running Discord) and compares them with theme/src,
// theme/variants and theme/mine.mjs. Exit code 1 when a class has gone, 2 when Discord's files couldn't be read.
import fs from 'node:fs';
import path from 'node:path';
const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const BASE = 'https://discord.com';
const get = async (url, tries = 3) => {
  try {
    const r = await fetch(BASE + url, { headers: { 'user-agent': 'Mozilla/5.0 m3e-classcheck' } });
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return await r.text();
  } catch (e) { if (tries > 1) return get(url, tries - 1); throw e; }
};
const CLASS = /\.([A-Za-z][A-Za-z0-9-]*)_([A-Za-z0-9_-]{6})(?![A-Za-z0-9_-])/g;

/* what the theme asks for: class -> files that name it */
const used = new Map();
const files = ['theme/mine.mjs', ...['theme/src', 'theme/variants'].flatMap(d => fs.readdirSync(path.join(root, d)).map(f => `${d}/${f}`))];
for (const f of files) {
  const text = fs.readFileSync(path.join(root, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|url\([^)]*\)/g, '');
  for (const m of text.matchAll(CLASS)) (used.get(`${m[1]}_${m[2]}`) || used.set(`${m[1]}_${m[2]}`, new Set()).get(`${m[1]}_${m[2]}`)).add(f);
}

/* what Discord ships: every stylesheet the page links or can load later */
let live;
try {
  const html = await get('/app');
  const urls = new Set(html.match(/\/assets\/[\w.-]+\.css/g));
  const runtime = await get(html.match(/\/assets\/web\.[0-9a-f]+\.js/)[0]);
  // the loader names later stylesheets three ways: 12===e → "<id>.<hash>.css", a literal "<id>.<hash>.css", and a {id: "<hash>"} map → "<hash>.css"
  for (const m of runtime.matchAll(/(\d+(?:e\d+)?)===\w+\)return""\+\w+\+"(\.[0-9a-f]{16}\.css)"/g)) urls.add(`/assets/${Number(m[1])}${m[2]}`);
  for (const m of runtime.matchAll(/"(\d+\.[0-9a-f]{16}\.css)"/g)) urls.add(`/assets/${m[1]}`);
  for (const map of runtime.matchAll(/\(\{((?:\d+(?:e\d+)?:"[0-9a-f]{16}",?)+)\}\)\[\w+\]\+"\.css"/g))
    for (const m of map[1].matchAll(/"([0-9a-f]{16})"/g)) urls.add(`/assets/${m[1]}.css`);
  live = new Set();
  const queue = [...urls];
  await Promise.all(Array.from({ length: 12 }, async () => {
    for (let u; (u = queue.pop());) for (const m of (await get(u)).matchAll(CLASS)) live.add(`${m[1]}_${m[2]}`);
  }));
  console.log(`${urls.size} Discord stylesheets, ${live.size} classes; the theme names ${used.size}`);
  if (live.size < 3000) throw new Error('too few classes found: Discord changed how it ships CSS');
} catch (e) { console.error('could not read Discord: ' + e.message); process.exit(2); }

const missing = [...used.keys()].filter(c => !live.has(c)).sort().map(c => {
  const name = c.slice(0, c.length - 7);
  return { class: c, files: [...used.get(c)], now: [...live].filter(l => l.slice(0, -7) === name).sort() };
});
for (const m of missing) console.log(`GONE  .${m.class}  (${m.files.join(', ')})\n      same name now: ${m.now.length ? m.now.slice(0, 6).map(c => '.' + c).join(' ') + (m.now.length > 6 ? ` … ${m.now.length} in all` : '') : 'none'}`);
console.log(missing.length ? `${missing.length} of ${used.size} classes are gone` : 'every class still exists');
const out = process.argv.indexOf('--json');
if (out > 0) fs.writeFileSync(process.argv[out + 1], JSON.stringify(missing, null, 1));
process.exit(missing.length ? 1 : 0);
