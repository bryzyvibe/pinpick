// Pinterest: names, numbering and folders.
import { start, ok, sleep, R } from './common.mjs'; const [,, D, port] = process.argv; const t = await start(D, port, 'https://www.pinterest.com/ideas/?q=ui%20animation');
await t.click('[data-act=start]'); await sleep(700); await t.click('[data-act=all]'); await sleep(900); const tray = await t.get('pinpickTray'); const pics = tray.filter(i => !i.isVideo); console.log('picked', tray.length);
console.log(await t.b.sw.ev(`${JSON.stringify(tray.slice(0, 14).map(i => ({ title: i.title, alt: i.alt })))}.map(i => i.title + '  →  ' + PinpickNames.nameFor(i)).join('\\n')`));
const set = (s) => t.set({ pinpickSettings: { skipDuplicates: false, ...s } });
await t.choose('Pinterest Pins', ['Launch Videos/09 a.mp4', 'App UI/17 b.jpg', 'ui animation 2026-12-01/03 c.jpg', 'X Posts/01 d.jpg']); await sleep(900); await t.back();
await set({ layout: 'collection', collection: 'launch videos', collections: ['launch videos', 'Gone'], place: 'downloads' }); await sleep(500);
await t.click('[data-act=dest]'); await sleep(900); const rows = await t.p.ev(`[...${R}.querySelectorAll('.clist .row')].map(r => r.textContent.trim()).join()`); ok(rows === 'Launch Videos,App UI', 'menu lists the folders on disk: ' + rows);
console.log('locations:', await t.q('.places')); await t.b.shot(t.p, D + '/menu.jpg'); await t.click('[data-act=dest]');
let r = await t.save(pics.slice(0, 1)); console.log(r.st, r.added); ok(/\/10 /.test(r.added[0]), 'Downloads: carries on after 09 in the folder'); ok(await t.get('pinpickSame') === null, 'not called the same place when the file is not there');
await set({ layout: 'collection', collection: 'App UI', place: 'chosen' }); await sleep(400); r = await t.save(pics.slice(0, 2)); console.log(r.st); const names = await t.opt.ev(`PinpickFolder.highest(['App UI'])`); ok(names === 19 && r.added.length === 0, 'chosen folder: 17 → 19 after two picks: ' + names);
ok(await t.opt.ev(`(async () => { const ok1 = await PinpickFolder.holds(['Launch Videos'], '09 a.mp4', 5), no = await PinpickFolder.holds(['Launch Videos'], '09 a.mp4', 6); return ok1 && !no; })()`), 'recognises a file by name, size and time');
// now pretend the just-downloaded file does show up in the chosen folder
await t.b.sw.ev(`(() => { const old = look; globalThis.look = async (a) => a.holds ? { same: true } : old(a); })()`); await set({ layout: 'collection', collection: 'Launch Videos', place: 'downloads' }); await sleep(400); r = await t.save(pics.slice(2, 3)); console.log(r.added);
ok(await t.get('pinpickSame') === 'Pinterest Pins', 'learns that both are one place'); await sleep(500); await t.click('[data-act=dest]'); await sleep(900); const pl = await t.q('.places'); ok(/^Downloads\s*Choose a folder…$/.test(pl), 'one location left: ' + pl); await t.b.shot(t.p, D + '/menu2.jpg'); await t.click('[data-act=dest]');
await set({ layout: 'collection', collection: 'Launch Videos', place: 'chosen' }); await sleep(400); r = await t.save(pics.slice(3, 4)); ok(r.added.length === 1 && await t.p.ev(`!${R}.querySelector('.reveal').hidden`), 'then saves through Downloads, with Show in Finder: ' + r.added);
console.log((await t.get('pinpickLog')).slice(-5).map(e => e.event + ': ' + e.detail)); process.exit(0);
