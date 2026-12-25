// What most suites need: the extension in a fresh browser, one page, and helpers for the bar, storage and saved files.
import { open, ok, sleep, R } from './lib.mjs'; export { ok, sleep, R }; const fs = await import('node:fs');
export async function start(D, port, url) {
  const b = await open(port, D + '/ext'); const files = () => fs.readdirSync(D + '/dl', { recursive: true }).filter(f => /\.\w{3,4}$/.test(f)).sort(); const p = await b.tab(url);
  if (url.includes('pinterest')) { // sometimes it sends signed-out visitors an empty page, so try another
    const pins = `!!document.getElementById('pinpick-root') && document.querySelectorAll('[data-grid-item] img, [data-test-id=pin] img').length > 5`;
    for (let i = 1; i <= 70 && (await p.ev(pins)) !== true; i++) { await sleep(1000); if (i % 20 === 0) await p.P('Page.navigate', { url: 'https://www.pinterest.com/ideas/' }, 9000); }
    if ((await p.ev(pins)) !== true) { console.log('FAIL  Pinterest sent a page with no pins, so nothing could be tested. Try again later.'); process.exit(0); }
    await sleep(1500);
  } else await sleep(3500);
  await b.call('Target.activateTarget', { targetId: p.id });
  const get = async (k) => JSON.parse(await b.sw.ev(`chrome.storage.local.get('${k}').then(r => JSON.stringify(r['${k}'] ?? null))`)); const set = (o) => b.sw.ev(`chrome.storage.local.set(${JSON.stringify(o)})`);
  const q = (s) => p.ev(`${R}.querySelector(${JSON.stringify(s)})?.textContent.trim()`); const click = (s) => p.ev(`${R}.querySelector(${JSON.stringify(s)}).click()`);
  const save = async (tray) => {
    await set({ pinpickTray: tray });
    await sleep(900);
    const was = new Set(files());
    await click('[data-act=download]');
    let st = '', prev = '', prevFiles = was.size;
    const seen = new Set();
    const startAt = Date.now();
    let movedAt = startAt;
    while (Date.now() - startAt < 180000) {
      await sleep(40);
      const [dl, nextSt] = await p.ev(`[${R}.querySelector('[data-act=download]')?.textContent.trim() || '', ${R}.querySelector('.count')?.textContent.trim() || '']`);
      st = nextSt || '';
      const snap = `${dl} | ${st}`;
      seen.add(snap);
      const count = files().length;
      if (snap !== prev || count !== prevFiles) {
        prev = snap;
        prevFiles = count;
        movedAt = Date.now();
      }
      if (/^Saved|failed|Stopped|Already/.test(st)) break;
      if (Date.now() - movedAt > 20000) break;
    }
    await sleep(500);
    return { st, seen: [...seen], added: files().filter(f => !was.has(f)) };
  };
  // a chosen folder, stood in for by the extension's private storage
  const opt = await b.tab(`chrome-extension://${b.id}/options.html`); await sleep(700);
  const choose = (name, inside) => opt.ev(`(async () => { const r = await navigator.storage.getDirectory(); const d = await r.getDirectoryHandle(${JSON.stringify(name)}, { create: true }); for (const f of ${JSON.stringify(inside)}) { let x = d; const parts = f.split('/'); const leaf = parts.pop(); for (const q of parts) x = await x.getDirectoryHandle(q, { create: true }); const h = await x.getFileHandle(leaf, { create: true }); const w = await h.createWritable(); await w.write('hello'); await w.close(); } window.showDirectoryPicker = async () => d; document.getElementById('choose').click(); })()`);
  const back = () => b.call('Target.activateTarget', { targetId: p.id }); await back();
  return { b, p, files, get, set, q, click, save, opt, choose, back };
}
