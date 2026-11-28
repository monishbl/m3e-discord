// node tools/selcheck.mjs dist/m3e-midnight.theme.css [...]  -> selectors the running Chromium (Discord on :9222) rejects
// Each rule's selector is parsed on its own, so one bad selector can't hide behind a valid one. (:is()/:where() are
// forgiving: a bad argument inside them is dropped silently and won't show up here.)
import fs from 'node:fs';
import { connect } from './cdp-lib.mjs';
const { evaluate, close } = await connect();
let bad = 0;
for (const file of process.argv.slice(2)) {
  const css = fs.readFileSync(file, 'utf8');
  const r = await evaluate(`(()=>{const src=${JSON.stringify(css)}.replace(/\\/\\*[\\s\\S]*?\\*\\//g,'');const miss=[];let buf='',n=0;
    for(const ch of src){if(ch==='{'){const sel=buf.trim();buf='';if(sel&&!sel.startsWith('@')&&!/^(from|to|[\\d.]+%)(\\s*,\\s*([\\d.]+%|from|to))*$/.test(sel)){n++;
      const t=document.createElement('style');t.textContent=sel+'{}';document.head.append(t);if(!t.sheet.cssRules.length)miss.push(sel.slice(0,140));t.remove()}}
      else if(ch==='}'||ch===';')buf='';else buf+=ch}return {n,miss}})()`);
  bad += r.miss.length;
  console.log(`${file}: ${r.n} selectors, ${r.miss.length ? 'INVALID:\n  ' + r.miss.join('\n  ') : 'all valid'}`);
}
close(); process.exit(bad ? 1 : 0);
