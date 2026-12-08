// Layout regression checks against the running Discord (start it with --remote-debugging-port=9222).
//   node tools/check.mjs [variant=midnight] [--shots <dir>]
// Switches Vencord to the locally installed build (node theme/build.mjs --install), walks the screens, measures, and
// puts your theme settings back. Nothing is sent: the sending/upload rows are local fakes, removed afterwards, and
// voice channels are only viewed, never joined. Channel paths come from theme/config.json → "check".
import fs from 'node:fs';
import path from 'node:path';
import { connect } from './cdp-lib.mjs';
const cfg = JSON.parse(fs.readFileSync(new URL('../theme/config.json', import.meta.url))).check;
if (!cfg) { console.error('add a "check" block to theme/config.json (see config.example.json)'); process.exit(2); }
const variant = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'midnight';
const shots = process.argv.includes('--shots') ? process.argv[process.argv.indexOf('--shots') + 1] : null;
const [W, H] = (process.env.SIZE || '1600x1000').split('x').map(Number);

const { send, evaluate, close } = await connect();
const run = async (body) => {
  const r = await evaluate(`(async()=>{const T=window.__m3eT;${body}})()`);
  if (r && r.error) throw new Error(r.error);
  return r;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
await evaluate(`window.__m3eT={
  W: Vencord.Webpack, C: Vencord.Webpack.Common,
  $: s => document.querySelector(s), $$: s => [...document.querySelectorAll(s)],
  r: e => { const b = (typeof e === 'string' ? document.querySelector(e) : e)?.getBoundingClientRect(); return b && b.width ? { l: Math.round(b.left), t: Math.round(b.top), r: Math.round(b.right), b: Math.round(b.bottom), w: Math.round(b.width), h: Math.round(b.height) } : null; },
  css: (e, p, pseudo) => getComputedStyle(typeof e === 'string' ? document.querySelector(e) : e, pseudo).getPropertyValue(p).trim(),
  wait: ms => new Promise(r => setTimeout(r, ms)),
  go: async p => { Vencord.Webpack.Common.NavigationRouter.transitionTo(p); await new Promise(r => setTimeout(r, 1800)); },
}; 1`);
const voiceNow = () => run(`return String(T.W.findStore('SelectedChannelStore').getVoiceChannelId())`);
const startVoice = await voiceNow();

const saved = await run(`return {links:[...Vencord.Settings.themeLinks], enabled:[...Vencord.Settings.enabledThemes], path: location.pathname}`);
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'pass' : 'FAIL'}  ${name}${detail ? '  · ' + detail : ''}`); };
// a window on a hidden workspace draws no frames: captures never return and virtualised lists stop rendering
const frames = await run(`let n=0;await Promise.race([new Promise(r=>{const f=()=>{++n>3?r():requestAnimationFrame(f)};requestAnimationFrame(f)}),T.wait(800)]);return n`);
const drawing = frames > 3;
if (!drawing) console.log('note  Discord is not drawing (hidden window): no screenshots, list test skipped');
const snap = async name => { if (!shots || !drawing) return; fs.mkdirSync(shots, { recursive: true }); const r = await Promise.race([send('Page.captureScreenshot', { format: 'png' }), sleep(6000)]); if (!r) return; fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(r.result.data, 'base64')); };
const j = o => JSON.stringify(o);

const restore = async () => {
  await run(`document.getElementById('m3e-still')?.remove();Vencord.Settings.enabledThemes=${j(saved.enabled)};Vencord.Settings.themeLinks=${j(saved.links)};Vencord.Webpack.Common.NavigationRouter.transitionTo(${j(saved.path)})`);
  await send('Emulation.clearDeviceMetricsOverride');
};
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { await restore(); process.exit(130); });
try {
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await run(`Vencord.Settings.themeLinks=[];Vencord.Settings.enabledThemes=[];await T.wait(400);Vencord.Settings.enabledThemes=['m3e-${variant}.theme.css'];await T.wait(2500);
    const s=document.createElement('style');s.id='m3e-still';s.textContent='#app-mount *,#app-mount *::before,#app-mount *::after{transition:none!important;animation-duration:0s!important;animation-delay:0s!important}';document.head.append(s);
    T.C.FluxDispatcher.dispatch({type:'LAYER_POP'});`);

  // ── shell: server channel ──
  await run(`await T.go(${j(cfg.channel)})`);
  await snap('channel');
  const shell = await run(`const gap=parseFloat(T.css(document.body,'--gap'))||8;
    return {gap, vw:innerWidth, vh:innerHeight, sw:document.documentElement.scrollWidth,
      rail:T.r('.guilds_pog62O'), side:T.r('.sidebarList_pog62O'), panels:T.r('.panels_pog62O'), head:T.r('.chat_z_gUBg > .subtitleContainer_z_gUBg'),
      chat:T.r('.chatContent_z_gUBg .messagesWrapper_8AE1Qq'), bar:T.r('.channelTextArea_z_gUBg'), members:T.r('.container_86es0b'),
      win:T.r('.bar_3zSH5d:not(.systemBar_3zSH5d) .winButtons_3zSH5d'), toolbar:T.r('.toolbar_ybUK7Z'),
      islandBg:T.css('.sidebarList_pog62O','background-color'), frameBg:T.css('.bg_Fd0FEH','background-color'), islandRadius:T.css('.sidebarList_pog62O','border-top-left-radius')}`);
  const g = shell.gap, near = (a, b, tol = 2) => Math.abs(a - b) <= tol;
  const need = ['rail', 'side', 'panels', 'head', 'chat', 'bar'].filter(k => !shell[k]);
  check('shell: all panels present', !need.length, need.join(','));
  if (!need.length) {
    const { side, panels, head, chat, bar, members, win, toolbar, vw, vh, rail } = shell;
    check('shell: no page overflow', shell.sw <= vw, `scrollWidth ${shell.sw}/${vw}`);
    check('shell: islands are tonal and rounded', shell.islandBg !== shell.frameBg && parseFloat(shell.islandRadius) >= 12, `${shell.islandBg} on ${shell.frameBg}, r=${shell.islandRadius}`);
    check('shell: gap sidebar→chat', near(chat.l - side.r, g), `${chat.l - side.r}px (gap ${g})`);
    check('shell: user panel at the bottom with one gap', near(vh - panels.b, g), `${vh - panels.b}px`);
    check('shell: user panel spans rail + sidebar', near(panels.l, g, 3) && near(panels.r, side.r), `${panels.l}..${panels.r} vs side ..${side.r}`);
    check('shell: channel list stops above the user panel', near(panels.t - side.b, g), `${panels.t - side.b}px`);
    check('shell: header above messages by one gap', near(chat.t - head.b, g), `${chat.t - head.b}px`);
    check('shell: chat bar bottom gap', near(vh - bar.b, g), `${vh - bar.b}px`);
    check('shell: chat bar matches the messages island', near(bar.l, chat.l) && near(bar.r, chat.r), `bar ${bar.l}..${bar.r}, chat ${chat.l}..${chat.r}`);
    check('shell: rail is left of the sidebar', rail.r <= side.l + 1, `rail ..${rail.r}, side ${side.l}..`);
    if (members) check('shell: member list right of chat with gap', near(members.l - chat.r, g) && near(vw - members.r, g), `${members.l - chat.r}px / right ${vw - members.r}px`);
    check('titlebar: window controls inside the header', win && win.t >= head.t - 1 && win.b <= head.b + 1 && win.r <= head.r + 1, j(win));
    if (win && toolbar) {
      const last = await run(`const k=T.$$('.chat_z_gUBg > .subtitleContainer_z_gUBg .toolbar_ybUK7Z > *').map(T.r).filter(Boolean);return Math.max(...k.map(x=>x.r))`);
      const trail = await run(`return T.$$('.bar_3zSH5d:not(.systemBar_3zSH5d) .trailing_3zSH5d > *').map(T.r).filter(Boolean).reduce((m,x)=>Math.min(m,x.l),1e9)`);
      check('titlebar: header tools do not overlap the bar buttons', last <= trail + 1, `tools ..${last}, bar buttons ${trail}..`);
    }
  }
  for (const v of ['1.5', '3']) {
    const t = await run(`const s=document.createElement('style');s.textContent=':root:root:root{--m3e-titlebar:${v}}';document.head.append(s);await T.wait(300);const o={side:T.r('.sidebarList_pog62O').t};s.remove();await T.wait(200);return o`);
    check(`titlebar: height step ${v}`, near(t.side, v === '3' ? 32 : 20), `list top ${t.side}px`);
  }

  const mid = await run(`const a=T.$('.channelTextArea_z_gUBg'),c=e=>{const r=e.getBoundingClientRect();return r.top+r.height/2};
    return [a.querySelector('[class*="attachButton_"]'),a.querySelector('[class*="placeholder_"]'),a.querySelector('[class*="buttons_"] svg')].filter(Boolean).map(e=>Math.round(c(e)-c(a)))`);
  check('chat bar: +, text and icons share the centre line', mid.length >= 2 && mid.every(d => Math.abs(d) <= 1), 'off centre by ' + j(mid));

  const bouncy = await run(`const still=document.getElementById('m3e-still');still.disabled=true;await T.wait(200);const split=s=>s.split(/,(?![^(]*\\))/).map(x=>x.trim());const bad=new Set();let n=0;
    for(const e of document.querySelectorAll('#app-mount *')){const c=getComputedStyle(e),props=split(c.transitionProperty),fns=split(c.transitionTimingFunction),durs=split(c.transitionDuration);
      props.forEach((p,i)=>{if(!/radius/.test(p)||parseFloat(durs[i%durs.length])===0)return;n++;const f=fns[i%fns.length];
        const v=f.startsWith('linear(')?f.slice(7,-1).split(',').map(parseFloat):f.startsWith('cubic-bezier(')?f.slice(13,-1).split(',').filter((_,k)=>k%2).map(parseFloat):[0];
        if(Math.max(...v)>1.005)bad.add(e.className.toString().split(' ')[0])})}
    still.disabled=false;return {n,bad:[...bad].slice(0,5)}`);
  check('motion: no corner bounces (no square flashes)', !bouncy.bad.length, `${bouncy.n} animated corners${bouncy.bad.length ? ', overshooting: ' + bouncy.bad.join(' ') : ''}`);

  // ── settings flags: density and fonts ──
  const flags = await run(`const read=()=>({row:T.r('.wrapper_TNyK-N .link_TNyK-N')?.h,bar:T.$('.channelTextArea_z_gUBg')?.offsetHeight,font:T.css(document.body,'font-family'),title:T.css('.chat_z_gUBg > .subtitleContainer_z_gUBg','font-family')});
    const before=read();const s=document.createElement('style');s.textContent=':root:root:root{--m3e-density:compact;--m3e-font:"Comic Neue";--m3e-code-font:"Fira Code"}';document.head.append(s);await T.go('/channels/@me');await T.go(${j(cfg.channel)});
    const after=read();after.code=T.css(document.body,'--font-code');s.remove();await T.wait(300);return {before,after}`);
  check('density: compact shortens rows and chat bar', flags.after.row < flags.before.row && flags.after.bar < flags.before.bar, `row ${flags.before.row}→${flags.after.row}, bar ${flags.before.bar}→${flags.after.bar}`);
  check('fonts: --m3e-font and --m3e-code-font apply', /Comic Neue/.test(flags.after.font) && /Fira Code/.test(flags.after.code) && !/Comic Neue/.test(flags.before.font), flags.after.font.slice(0, 40));

  // ── messages: own right, others left, local sending + upload rows ──
  await run(`await T.go(${j(cfg.dm)});const sc=T.$('[data-list-id="chat-messages"]').closest('[class*="scroller_"]');sc.scrollTop=sc.scrollHeight;await T.wait(900)`);
  await snap('dm');
  const msg = await run(`const own=li=>T.css(li,'--m3e-own')==='1';const col=li=>T.r(li.querySelector('.container_YUQhib'));
    const rows=T.$$('li.messageListItem_SY_P2T');
    const media=rows.filter(li=>li.querySelector('.mosaicItem_BwHv05')).map(li=>({own:own(li),img:T.r(li.querySelector('.oneByOneGrid_idVBIj, .mosaicItem_BwHv05')),col:col(li)}));
    const bubbles=rows.filter(li=>li.querySelector('.messageContent_2i8Bfm')?.textContent.trim()).map(li=>({own:own(li),b:T.r(li.querySelector('.messageContent_2i8Bfm:not(.repliedTextContent_2i8Bfm)')),row:T.r(li)})).filter(x=>x.b);
    return {media,bubbles}`);
  const mineB = msg.bubbles.filter(x => x.own), theirB = msg.bubbles.filter(x => !x.own);
  check('messages: own bubbles hug the right', mineB.length && mineB.every(x => x.row.r - x.b.r <= 24), `${mineB.length} own, max inset ${Math.max(0, ...mineB.map(x => x.row.r - x.b.r))}px`);
  check('messages: others stay left', theirB.length && theirB.every(x => x.b.l - x.row.l <= 90), `${theirB.length} others`);
  const mineM = msg.media.filter(x => x.own && x.img), theirM = msg.media.filter(x => !x.own && x.img);
  if (mineM.length) check('messages: own images flush right', mineM.every(x => near(x.img.r, x.col.r)), j(mineM.map(x => x.col.r - x.img.r)));
  if (theirM.length) check('messages: others’ images flush left', theirM.every(x => near(x.img.l, x.col.l)), '');
  const upl = await run(`const D=T.C.FluxDispatcher,ch=location.pathname.split('/').pop(),id='m3echeck'+Date.now();
    const file={id,isPreparing:false,items:[{id:'i'+id,filename:'check.png',size:128000,item:{platform:1,file:{name:'check.png',size:128000,type:'image/png'}}}],preparedCount:1,preparedTotal:1,currentSize:0,totalSize:128000,loaded:30000,progress:.25,name:'check.png'};
    D.dispatch({type:'UPLOAD_START',channelId:ch,file,uploader:{_aborted:false,_errored:false,cancel(){}},message:null});await T.wait(900);
    const row=T.$$('[data-list-id="chat-messages"] > div.cozy_2i8Bfm').at(-1);const card=row&&T.r(row.querySelector('[class*="file_"]'));
    const o={found:!!card,own:row&&T.css(row,'--m3e-own'),inset:card&&Math.round(row.getBoundingClientRect().right-card.r)};
    D.dispatch({type:'UPLOAD_FAIL',channelId:ch,file});await T.wait(300);o.left=T.W.findStore('UploadStore').getFiles(ch).length;return o`);
  check('messages: upload in progress sits right', upl.found && upl.inset <= 24, j(upl));
  check('check: fake upload removed', upl.left === 0, '');

  const dm = await run(`return T.$$('.channel_zln_tS.dm_zln_tS [class*="interactive_"]').slice(0,4).map(e=>({bg:T.css(e,'background-color'),r:parseFloat(T.css(e,'border-top-left-radius'))}))`);
  check('dm list: rows are cards with grouped corners', dm.length > 1 && dm.every(x => x.bg !== 'rgba(0, 0, 0, 0)') && dm[0].r === 16, j(dm.map(x => x.r)));

  // ── image viewer ──
  const view = await run(`const url='https://cdn.discordapp.com/embed/avatars/0.png';Vencord.Util.openMediaModal({items:[{url,original:url,proxyUrl:url,type:'IMAGE',width:256,height:256}]});await T.wait(1200);
    const c=T.$('.carouselModal_7QK1F9');const o={car:T.r(c),wrapAnim:c&&T.css(c.parentElement,'animation-name'),wrapTf:c&&T.css(c.parentElement,'transform')};Vencord.Util.closeAllModals();await T.wait(500);return o`);
  check('viewer: fills the window', view.car && view.car.w > W * 0.85 && view.car.h > H * 0.8, j(view));

  // ── message menu ──
  const mb = await run(`const m=T.$$('li.messageListItem_SY_P2T .messageContent_2i8Bfm').filter(e=>e.textContent.trim()).at(-2);const r=m.getBoundingClientRect();return {x:Math.round(r.left+8),y:Math.round(r.top+r.height/2)}`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...mb, button: type === 'mouseMoved' ? 'none' : 'right', clickCount: 1 });
  await sleep(900); await snap('menu');
  const menu = await run(`const m=T.$('.menu_M3qk4j');const s=m&&m.querySelector('[class*="separator_"]');return m?{box:T.r(m),opacity:T.css(m,'opacity'),border:s&&T.css(s,'border-bottom-width'),line:s&&T.css(s,'height','::after'),radius:T.css(m,'border-top-left-radius')}:null`);
  check('menu: opens, opaque, rounded, on screen', menu && menu.opacity === '1' && parseFloat(menu.radius) >= 12 && menu.box.b <= H && menu.box.r <= W, j(menu));
  check('menu: one divider line', menu && menu.border === '0px' && menu.line === '1px', menu ? `border ${menu.border}, line ${menu.line}` : '');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });

  // ── long channel list ──
  await run(`const c=T.W.findStore('GuildChannelStore').getChannels(${j(cfg.longListGuild)}).SELECTABLE.map(x=>x.channel).find(c=>c.type===0);await T.go('/channels/${cfg.longListGuild}/'+c.id)`);
  const list = await run(`const ch=T.$('#channels');for(let i=0;i<60&&ch.scrollTop+ch.clientHeight<ch.scrollHeight-1;i++){ch.scrollTop+=300;await T.wait(120)}ch.scrollTop=ch.scrollHeight;await T.wait(700);
    const last=T.$$('#channels li').at(-1).getBoundingClientRect(),side=T.$('.sidebarList_pog62O').getBoundingClientRect();
    return {gap:Math.round(side.bottom-last.bottom),scrolls:ch.scrollHeight>ch.clientHeight,atEnd:ch.scrollTop+ch.clientHeight>=ch.scrollHeight-1}`);
  /* a gap of hundreds of px means the virtualised rows stopped rendering (window not on screen), not a padding fault */
  if (drawing && list.scrolls && list.atEnd && list.gap < 100) check('lists: room under the last channel', list.gap >= 6 && list.gap <= 16, `${list.gap}px`);
  else console.log(`note  list test skipped (${j(list)})`);

  // ── voice channel page (viewed, not joined) ──
  await run(`await T.go(${j(cfg.voice)})`); await snap('voice');
  const vc = await run(`return {wrap:T.r('.wrapper_hbKzX7'),side:T.r('.sidebarList_pog62O'),panels:T.r('.panels_pog62O'),gap:parseFloat(T.css(document.body,'--gap'))||8,vh:innerHeight}`);
  check('voice: page fills the height', vc.wrap && vc.vh - vc.wrap.b <= vc.gap + 2, vc.wrap ? `${vc.vh - vc.wrap.b}px left below` : 'no call view');

  // ── other screens (viewed only; nothing is clicked or joined): nothing runs off the side or under the bar buttons ──
  const extra = await run(`const G=T.W.findStore('GuildStore').getGuilds(),C=T.W.findStore('GuildChannelStore'),found={};
    for(const g of Object.keys(G))for(const k of ['SELECTABLE','VOCAL'])for(const {channel:c} of C.getChannels(g)[k]||[]){
      const t={15:'forum',13:'stage',5:'announcements'}[c.type];if(t&&!found[t])found[t]='/channels/'+g+'/'+c.id}
    return found`);
  for (const [name, p] of Object.entries({ shop: '/shop', nitro: '/store', quests: '/quest-home', discovery: '/discovery/servers', ...extra })) {
    await run(`await T.go(${j(p)});await T.wait(1200)`); await snap(name);
    const o = await run(`const bar=T.$$('.bar_3zSH5d:not(.systemBar_3zSH5d) .trailing_3zSH5d > *').map(T.r).filter(Boolean);
      const box=bar.length&&{l:Math.min(...bar.map(x=>x.l)),r:Math.max(...bar.map(x=>x.r)),t:Math.min(...bar.map(x=>x.t)),b:Math.max(...bar.map(x=>x.b))};
      const under=!box?[]:T.$$('#app-mount :is(button,[role=button],a,input,[role=tab])').filter(e=>!e.closest('.bar_3zSH5d')).filter(e=>{const x=T.r(e);return x&&x.h<80&&x.l<box.r-2&&x.r>box.l+2&&x.t<box.b-2&&x.b>box.t+2&&T.css(e,'visibility')!=='hidden'}).map(e=>(e.getAttribute('aria-label')||e.textContent||e.className.toString()).trim().slice(0,30));
      return {path:location.pathname.split('/')[1],sw:document.documentElement.scrollWidth,vw:innerWidth,under}`);
    check(`screen ${name}: no overflow, nothing under the bar buttons`, o.sw <= o.vw && !o.under.length, o.under.length ? 'covered: ' + o.under.join(' | ') : `${o.sw}/${o.vw} ${o.path}`);
  }

  // ── friends and settings ──
  await run(`await T.go('/channels/@me')`); await snap('friends');
  const fr = await run(`return {head:T.r('.container_zrUwGA > .container_ybUK7Z'),people:T.r('.peopleColumn_zrUwGA'),now:T.r('.nowPlayingColumn_zrUwGA'),vh:innerHeight,vw:innerWidth,gap:parseFloat(T.css(document.body,'--gap'))||8}`);
  check('friends: header and columns separated', fr.head && fr.people && Math.abs(fr.people.t - fr.head.b - fr.gap) <= 2 && fr.vh - fr.people.b <= fr.gap + 2, j(fr.people));
  await run(`T.C.SettingsRouter.openUserSettings('appearance_panel');await T.wait(1800)`); await snap('settings');
  const set = await run(`const sw=T.$('.switchIndicator_9AraPt');return {sw:sw&&{w:sw.offsetWidth,h:sw.offsetHeight}}   /* layout size: a hidden window can stall mid-zoom */`);
  check('settings: opens with M3 switches', set.sw && set.sw.w === 52 && set.sw.h === 32, j(set.sw));
  await run(`T.C.FluxDispatcher.dispatch({type:'LAYER_POP'});Vencord.Util.closeAllModals()`);
} finally {
  await restore();
}
check('check: voice untouched', (await voiceNow()) === startVoice, '');
const failed = results.filter(r => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed (${variant}, ${W}x${H})`);
close(); process.exit(failed ? 1 : 0);
