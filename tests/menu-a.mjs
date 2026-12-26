// The "Save picks into" menu, part A: sort options, collections, Show in Finder.
const [,, E, PORT] = process.argv;
const DL = `${E}/dl`;
const fs = await import('node:fs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 30; i++) { try { await fetch(`http://127.0.0.1:${PORT}/json/version`); break; } catch { await sleep(500); } }
const ver = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
const ws = new WebSocket(ver.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 0; const pending = new Map();
ws.addEventListener('message', (m) => { const msg = JSON.parse(m.data); if (msg.id && pending.has(msg.id)) { const { res, rej } = pending.get(msg.id); pending.delete(msg.id); msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result); } });
const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const i = ++id; setTimeout(() => rej(new Error('no reply: ' + method + ' ' + String(params.expression || '').slice(0, 80))), /pinpickTray|saveAll/.test(params.expression || '') ? 8000 : 5000); pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });
const attach = async (targetId) => { const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }); const P = (m, p) => send(m, p, sessionId);
  const ev = async (expr) => { const r = await P('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400)); return r.result.value; }; return { P, ev }; };
const t0 = Date.now(); const ok = (c, label) => console.log(((Date.now()-t0)/1000).toFixed(0).padStart(3) + 's', `${c ? 'PASS' : 'FAIL'}  ${label}`);
const files = () => fs.readdirSync(DL, { recursive: true }).filter((f) => /\.\w{3,4}$/.test(f) && !f.includes('.DS_Store')).sort();

const { id: extId } = await send('Extensions.loadUnpacked', { path: `${E}/ext` });
await sleep(1500);
const sw = (await send('Target.getTargets')).targetInfos.find((t) => t.type === 'service_worker' && t.url.includes(extId));
const w = await attach(sw.targetId);
await w.ev(`chrome.storage.local.set({ testFlatten: false, pinpickSettings: { skipDuplicates: false } })`);
const log = async () => JSON.parse(await w.ev(`chrome.storage.local.get('pinpickLog').then(r => JSON.stringify((r.pinpickLog||[]).map(e => e.event + ': ' + e.detail)))`));

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const p = await attach(targetId);
await p.P('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 2, mobile: false });
const R = `document.getElementById('pinpick-root').shadowRoot`;
let picked = '';
for (let tries = 0; tries < 5 && !/selected/.test(picked); tries++) {
  await p.P('Page.navigate', { url: 'https://www.pinterest.com/ideas/?q=ui%20animation' });
  let loaded = false; for (let i = 0; i < 80; i++) { await sleep(300); if (await p.ev(`!!document.getElementById('pinpick-root') && document.querySelectorAll('[data-grid-item] img, [data-test-id=pin] img').length > 5`).catch(() => false)) { loaded = true; break; } } if (!loaded) continue; await sleep(1200);
  await p.ev(`(() => { const m=[...document.querySelectorAll('div')].find(d=>/Welcome to Pinterest/.test(d.textContent) && d.querySelector('input[type=password]') && getComputedStyle(d).position==='fixed'); if (m) m.style.display='none'; document.body.style.overflow='auto'; HTMLMediaElement.prototype.play=function(){return Promise.resolve()}; ${R}.querySelector('[data-act=start]').click(); })()`);
  await sleep(800);
  await p.ev(`${R}.querySelector('[data-act=all]').click()`); await sleep(400);
  console.log('try', tries, Math.round((Date.now()-t0)/1000)+'s', 'imgs', await p.ev(`document.images.length + ' grid ' + document.querySelectorAll('[data-grid-item]').length + ' pinpick ' + !!document.getElementById('pinpick-root')`));
  picked = await p.ev(`${R}.querySelector('.count').textContent`);
}
console.log('picked:', picked);
const setTray = (n) => w.ev(`chrome.storage.local.get('pinpickTray').then(async r => { const t=(r.pinpickTray||[]).slice(0, ${n}); if (t[0]) t[0].title = 'Minimal Opal Logo / Black: Background?'; await chrome.storage.local.set({pinpickTray: t}); return t.length; })`);
const pickAgain = async (n) => { await p.ev(`${R}.querySelector('[data-act=all]').click()`); await sleep(1500); await setTray(n); await sleep(1200); };
const runDownload = async () => {
  await p.ev(`${R}.querySelector('[data-act=download]').click()`);
  let status = '';
  for (let i = 0; i < 200 && !/Saved|failed/.test(status); i++) { await sleep(100); status = await p.ev(`${R}.querySelector('.count').textContent`); }
  return status;
};


const shot = async (o, name) => { const s = await o.P('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(`${E}/${name}.png`, Buffer.from(s.data, 'base64')); };
const settings = async () => JSON.parse(await w.ev(`chrome.storage.local.get('pinpickSettings').then(r => JSON.stringify(r.pinpickSettings || {}))`));
const click = (sel) => p.ev(`${R}.querySelector(${JSON.stringify(sel)}).click()`);
const text = (sel) => p.ev(`${R}.querySelector(${JSON.stringify(sel)}).textContent`);
const type = async (v) => { await p.ev(`(() => { const f = ${R}.querySelector('.cfind'); f.value = ${JSON.stringify(v)}; f.dispatchEvent(new Event('input')); f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`); await sleep(600); };
const optTabs = async () => (await send('Target.getTargets')).targetInfos.filter((t) => t.type === 'page' && t.url.includes('options.html'));
const reveal = () => p.ev(`(() => { const b = ${R}.querySelector('.reveal'); return b.hidden ? '' : b.textContent.trim(); })()`);
// close the welcome tab that opens on install
for (const t of await optTabs()) await send('Target.closeTarget', { targetId: t.targetId });
await send('Target.activateTarget', { targetId }); await sleep(500);

// --- menu
await click('[data-act=dest]'); await sleep(600);
const day = new Date().toLocaleDateString('en-CA');
ok(await text('.cpath') === `Downloads › Pinterest Pins › ui animation ${day}`, 'menu shows the exact folder: ' + await text('.cpath'));
await shot(p, 'menu22-a');
for (const [k, want] of [['search', 'Downloads › Pinterest Pins › ui animation'], ['date', `Downloads › Pinterest Pins › ${day}`], ['none', 'Downloads › Pinterest Pins']]) {
  await click(`.layouts [data-key="${k}"]`); await sleep(350);
  ok((await settings()).layout === k && await text('.cpath') === want && await p.ev(`!${R}.querySelector('.cpop').hidden`), `"${k}" applies in place: ${want}`);
}
await setTray(1); await sleep(900);
await click('[data-act=dest]'); await sleep(200);
let before = new Set(files()); let status = await runDownload(); let added = files().filter((f) => !before.has(f));
ok(added.length === 1 && /^Pinterest Pins\/01 [^/]+$/.test(added[0]), 'No folders saves straight into Pinterest Pins: ' + added);
// --- collection -> Show in Finder
await pickAgain(2);
await click('[data-act=dest]'); await sleep(300); await type('QR code design');
await click('[data-act=dest]'); await sleep(300); await type('Brand moodboard');
await click('[data-act=dest]'); await sleep(500); await shot(p, 'menu22-coll');
ok(await p.ev(`${R}.querySelectorAll('.layouts .sel').length`) === 0 && await p.ev(`${R}.querySelector('.clist .tick').closest('.row').textContent.trim()`) === 'Brand moodboard', 'collection ticked, no sort option selected');
await click('[data-act=dest]'); await sleep(200);
before = new Set(files()); status = await runDownload(); added = files().filter((f) => !before.has(f)); await sleep(200);
ok(added.length === 2 && added.every((f) => f.startsWith('Pinterest Pins/Brand moodboard/')), 'collection batch: ' + status);
ok(await reveal() === 'Show in Finder', 'Show in Finder is offered for a collection in Downloads');
process.exit(0);
