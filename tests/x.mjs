// X, on a stand-in page (fake-x.html): X answers 403 to headless browsers. Never disguise the browser.
import { createServer } from 'node:http'; import { start, ok, sleep, R } from './common.mjs'; const [,, D, port] = process.argv; const t = await start(D, port, 'https://x.com/SpaceX');
await t.click('[data-act=start]'); await sleep(600); await t.click('[data-act=all]'); await sleep(900); const tray = await t.get('pinpickTray'); console.log(tray.map(i => [i.handle, i.text, i.title].join(' / ')).join('\n'));
const photo = tray.filter(i => !i.isVideo), video = tray.find(i => i.isVideo && !i.isGif);
const set = (s) => t.set({ pinpickSettings: { skipDuplicates: false, ...s } }); await set({ layout: 'collection', collection: 'launch videos' });
let r = await t.save(photo.slice(0, 2)); console.log(r.st, r.added); ok(r.added.length === 2 && /\/01 @/.test(r.added[0]) && /\/02 @/.test(r.added[1]), 'first batch 01, 02');
r = await t.save([video]); console.log(r.st, r.added, r.seen); ok(/\/03 @/.test(r.added[0]), 'second batch carries on at 03');
await t.b.sw.ev(`chrome.downloads.erase({})`); r = await t.save(photo.slice(0, 1)); ok(/\/04 @/.test(r.added[0]), 'still 04 after the browser history is cleared: ' + r.added);
await set({ layout: 'search', collection: 'launch videos' }); r = await t.save(photo.slice(0, 1)); const r2 = await t.save(photo.slice(1, 2)); console.log(r.added, r2.added); ok(/^X Posts\/.*\/01 /.test(r.added[0]) && /^X Posts\/.*\/02 /.test(r2.added[0]), 'a folder per search carries on too');
// two batches at once into one folder
await set({ layout: 'collection', collection: 'Both' }); const was = new Set(t.files()); await t.b.sw.ev(`Promise.all([0,1].map(i => saveAll({ items: ${JSON.stringify(photo.slice(0, 2))} }, null))).then(() => 1)`, 20000); const both = t.files().filter(f => !was.has(f)); ok(both.map(f => f.match(/\/(\d+) /)[1]).join() === '01,02,03,04', 'two batches at once get their own numbers: ' + both.length);
await t.set({ pinpickFlat: true }); await set({ layout: 'collection', collection: 'Flat (x)' }); // names that look like a pattern
await t.b.sw.ev(`globalThis.landedInFolder = async () => false`); r = await t.save(photo.slice(0, 1)); console.log(r.added);
// A video that takes about three seconds on any connection, from this computer, so there's progress to see.
const slow = createServer((_q, res) => { let n = 0; res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': 30 * 65536 }); const go = setInterval(() => { res.write(Buffer.alloc(65536)); if (++n === 30) { clearInterval(go); res.end(); } }, 100); }); await new Promise(r => slow.listen(0, '127.0.0.1', r));
await set({ layout: 'collection', collection: 'Slow' }); await t.b.sw.ev(`resolveVideo = async () => ({ url: 'http://127.0.0.1:${slow.address().port}/slow.mp4', kind: 'video' }); 1`); r = await t.save([video]); console.log(r.st, r.added, r.seen); ok(r.added.length === 1 && new Set(r.seen.map(s => (s.match(/^([1-9]\d?)%/) || [])[1]).filter(Boolean)).size >= 3, 'progress moves while one video downloads');
console.log(await t.get('pinpickTops'), (await t.get('pinpickLog')).slice(-3)); process.exit(0);
