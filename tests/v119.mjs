// Phase 1-3 craft, reliability & creator features:
// - Popover Escape/focus coordinator, GPU scaleX progress, reduced-motion, ARIA
// - Failed-pick retention + Retry failed + Stop/Cancel download
// - Duplicate-pick Saved indicator in Your picks
// - Sounds 2-tier toolbar, Vibe presets & filter, Paste YouTube URL drawer
// - Recent saves (history.html) search, filters, source links, 2-step clear
// - Settings inline folder error (no alert), diagnostics log, Backup & transfer round-trip
import { open, ok, sleep, R } from './lib.mjs';

const [, , D, port] = process.argv;
const b = await open(port, D + '/ext');
const get = async (k) => JSON.parse(await b.sw.ev(`chrome.storage.local.get(${JSON.stringify(k)}).then(r => JSON.stringify(r[${JSON.stringify(k)}] ?? null))`));
const set = (o) => b.sw.ev(`chrome.storage.local.set(${JSON.stringify(o)})`);

// ---- 1. Toolbar craft, Escape coordinator, failed retention, duplicate badge ----
const p = await b.tab('https://x.com/home', 1280, 900);
await sleep(2200);
await b.call('Target.activateTarget', { targetId: p.id });

// Verify reduced motion & scaleX progress fill & ARIA attributes
const craft = await p.ev(`(() => {
  const r = ${R};
  const css = r.querySelector('style').textContent;
  const pageCss = document.getElementById('pinpick-style')?.textContent || '';
  return JSON.stringify({
    reducedShadow: /prefers-reduced-motion:\\s*reduce/.test(css),
    reducedPage: /prefers-reduced-motion:\\s*reduce/.test(pageCss),
    scaleXFill: /transform:\\s*scaleX\\(0\\)/.test(css),
    easeOut: /--ease-out:\\s*cubic-bezier\\(0\\.23,\\s*1,\\s*0\\.32,\\s*1\\)/.test(css),
    ariaExpanded: ['picks', 'dest', 'format', 'board'].every((a) => r.querySelector('[data-act="' + a + '"]')?.getAttribute('aria-expanded') === 'false'),
  });
})()`).then(JSON.parse);
ok(craft.reducedShadow && craft.reducedPage, 'prefers-reduced-motion in shadow DOM and page CSS');
ok(craft.scaleXFill && craft.easeOut, 'GPU scaleX progress fill and --ease-out token');
ok(craft.ariaExpanded, 'dialog trigger buttons initialize aria-expanded="false"');

// Enter select mode, open Save picks into, focus a button inside it, press Esc:
// MUST close popover without exiting select mode and restore focus to dest button.
await p.ev(`${R}.querySelector('[data-act=start]').click()`);
await sleep(300);
await set({
  pinpickHistory: [
    {
      id: 'x-dup1',
      site: 'x',
      kind: 'image',
      title: 'Already saved poster',
      handle: 'designer',
      thumb: '',
      link: 'https://x.com/designer/status/999',
      file: '01 @designer – Already saved poster.jpg',
      folder: 'X Posts/Home feed',
      at: Date.now() - 60000,
    },
  ],
  pinpickTray: [
    { id: 'x-dup1', site: 'x', src: 'https://127.0.0.1:1/fail-one.jpg', title: '@designer', handle: 'designer', text: 'Already saved poster', topic: 'Home feed', link: 'https://x.com/designer/status/999' },
    { id: 'x-bad2', site: 'x', src: 'https://127.0.0.1:1/fail-two.jpg', title: '@studio', handle: 'studio', text: 'Broken image', topic: 'Home feed', link: 'https://x.com/studio/status/1000' },
  ],
});
await sleep(700);
await p.ev(`${R}.querySelector('[data-act=dest]').click()`);
await sleep(200);
await p.ev(`${R}.querySelector('.layouts [data-key="search"]').focus()`);
await p.ev(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
await sleep(200);
const escRes = await p.ev(`(() => {
  const r = ${R};
  return JSON.stringify({
    cpopClosed: r.querySelector('.cpop').hidden,
    stillSelecting: document.documentElement.classList.contains('pinpick-on'),
    recentLink: !!r.querySelector('.cpop [data-act=history]'),
  });
})()`).then(JSON.parse);
ok(escRes.cpopClosed && escRes.stillSelecting, 'Esc closes Save picks into without exiting select mode');
ok(escRes.recentLink, 'Recent saves link exists in Save picks into popover');

// Open Your picks and verify duplicate "Saved" badge renders for x-dup1
await p.ev(`${R}.querySelector('.count').click()`);
await sleep(300);
const dupBadge = await p.ev(`${R}.querySelectorAll('.tpick .was-saved').length`);
ok(dupBadge === 1, 'duplicate-pick Saved badge shown for previously saved item');
await p.ev(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
await sleep(150);

// Trigger download on unreachable URLs -> failed items MUST stay in tray with _err + Retry button
await p.ev(`${R}.querySelector('[data-act=download]').click()`);
let status = '';
for (let i = 0; i < 80 && !/failed|Saved/.test(status); i++) {
  await sleep(150);
  status = await p.ev(`${R}.querySelector('.count').textContent`);
}
await sleep(300);
const failState = await p.ev(`(() => {
  const r = ${R};
  const retry = r.querySelector('[data-act=retry]');
  return JSON.stringify({
    status: r.querySelector('.count').textContent.trim(),
    retryVisible: !!retry && !retry.hidden,
    retryText: retry ? retry.textContent.trim() : '',
  });
})()`).then(JSON.parse);
const trayAfterFail = await get('pinpickTray');
ok(trayAfterFail.length === 2 && trayAfterFail.every((x) => !!x._err), 'failed picks stay in tray with _err attached');
ok(failState.retryVisible && /Retry 2/.test(failState.retryText), 'Retry 2 button shown after failure: ' + failState.retryText);

// Verify real toolbar Stop button cancels ONLY its own tab, leaving another tab's save running (D2 / A3)
const otherTab = await b.tab(`chrome-extension://${b.id}/options.html`, 800, 600);
await sleep(400);
await b.call('Target.activateTarget', { targetId: p.id });
await b.sw.ev(`(() => {
  globalThis.__origSaveOne = saveOne;
  saveOne = (_i, signal) => new Promise((res, rej) => {
    const t = setTimeout(() => res({ kind: 'image', id: null, file: 'ok.jpg' }), 1400);
    signal.addEventListener('abort', () => { clearTimeout(t); rej(abortError()); });
  });
})()`);
const otherRun = otherTab.ev(
  `chrome.runtime.sendMessage({ type: 'pinpick:download', items: [{ id: 'x-stopB', site: 'x', src: 'https://pbs.twimg.com/media/StopTestB.jpg', topic: 't', day: 'd' }], forceDuplicate: true })`
);
await p.ev(`${R}.querySelector('[data-act=download]').click()`);
await sleep(350);
const stopLabel = await p.ev(`${R}.querySelector('[data-act=done]').textContent.trim()`);
await p.ev(`${R}.querySelector('[data-act=done]').click()`);
let stopStatus = '';
for (let i = 0; i < 60 && !/Stopped/.test(stopStatus); i++) {
  await sleep(100);
  stopStatus = await p.ev(`${R}.querySelector('.count').textContent.trim()`);
}
const otherRes = await otherRun;
await b.sw.ev(`saveOne = globalThis.__origSaveOne; delete globalThis.__origSaveOne;`);
ok(
  stopLabel === 'Stop' && /Stopped/.test(stopStatus) && otherRes && !otherRes.cancelled && otherRes.saved === 1,
  'Stop button cancels its own tab without interrupting another tab'
);

// ---- 2. Recent saves (history.html) ----
await set({
  pinpickHistory: [
    { id: 'p-1', site: 'pinterest', kind: 'image', title: 'Swiss Poster Grid', handle: '', thumb: '', link: 'https://www.pinterest.com/pin/12345/', file: '01 Swiss Poster Grid.jpg', folder: 'Pinterest Pins/Typography', at: Date.now() - 120000 },
    { id: 'yt-abc12345678', site: 'youtube', kind: 'mp3', title: 'Midnight Synth', handle: 'Analog Lab', thumb: '', link: 'https://www.youtube.com/watch?v=abc12345678', file: '01 Midnight Synth – Analog Lab.mp3', folder: 'YouTube/Songs', at: Date.now() - 60000 },
    { id: 'ig-9', site: 'instagram', kind: 'video', title: 'Motion reel', handle: 'motionlab', thumb: '', link: 'https://www.instagram.com/p/Dg745GERLp5/', file: '02 @motionlab – Motion reel.mp4', folder: 'Instagram/Reels', at: Date.now() - 10000 },
  ],
});
const hist = await b.tab(`chrome-extension://${b.id}/history.html`, 1000, 860);
await b.call('Target.activateTarget', { targetId: hist.id });
await sleep(600);
await b.shot(hist, D + '/history.jpg');
const h1 = await hist.ev(`JSON.stringify({
  rows: document.querySelectorAll('#list > li').length,
  count: document.querySelector('#countLabel').textContent.trim(),
  openLinks: [...document.querySelectorAll('#list a.primary')].map((a) => a.href),
})`).then(JSON.parse);
ok(h1.rows === 3 && h1.openLinks.length === 3, 'history renders all 3 saved items with Open source links');

// Filter by Audio kind + search
await hist.ev(`document.querySelector('#kindSeg button[data-kind=audio]').click()`);
await sleep(200);
ok((await hist.ev(`document.querySelectorAll('#list > li').length`)) === 1, 'history Audio filter narrows to MP3');
await hist.ev(`document.querySelector('#kindSeg button[data-kind=all]').click()`);
await sleep(150);

// Inline 2-step Clear history confirmation (no browser confirm dialog)
await hist.ev(`document.querySelector('#clearBtn').click()`);
await sleep(150);
ok(await hist.ev(`!document.querySelector('#clearYes').hidden && !document.querySelector('#clearNo').hidden`), 'inline 2-step Clear confirmation shown');
await hist.ev(`document.querySelector('#clearNo').click()`);
await sleep(150);
ok((await hist.ev(`document.querySelectorAll('#list > li').length`)) === 3, 'Cancel keeps history intact');

// ---- 3. Sounds 2-tier toolbar, Vibe presets & filter, Paste YouTube URL drawer ----
const sampleSounds = [
  { id: 's1', source: 'instagram', kind: 'original', title: 'Original audio', artist: 'studio', url: 'https://www.instagram.com/reels/audio/1/', vibe: 'Electronic, Minimal', savedAt: Date.now() - 5000, from: [{ link: 'https://www.instagram.com/p/AAA/', handle: 'studio', file: '01 reel', folder: 'Campaign', at: Date.now() }] },
  { id: 'yt-1', source: 'youtube', kind: 'song', title: 'Warm Tape', artist: 'Boards', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', vibe: 'Cinematic', savedAt: Date.now(), savedMp3: { videoId: 'dQw4w9WgXcQ', file: '01 Warm Tape.mp3', folder: 'YouTube / Songs', at: Date.now() }, from: [] },
];
await set({ pinpickSounds: sampleSounds });
const snd = await b.tab(`chrome-extension://${b.id}/sounds.html`, 1000, 860);
await b.call('Target.activateTarget', { targetId: snd.id });
await sleep(600);
await b.shot(snd, D + '/sounds-v119.jpg');

const sCheck = await snd.ev(`JSON.stringify({
  navLinks: document.querySelectorAll('.topnav a').length,
  vibeFilters: [...document.querySelectorAll('#vibeFilters button')].map((b) => b.textContent.trim()),
  pasteBtnVisible: !document.querySelector('#pasteYt').hidden,
  countText: document.querySelector('#countLabel').textContent.trim(),
})`).then(JSON.parse);
ok(sCheck.navLinks === 3 && sCheck.pasteBtnVisible, 'Sounds top nav and Paste YouTube URL button present');
ok(sCheck.vibeFilters.includes('Cinematic') && sCheck.vibeFilters.includes('Electronic'), 'dynamic Vibe filter pills rendered: ' + sCheck.vibeFilters.join(', '));

// Click Vibe filter "Cinematic" -> narrows to 1 item
await snd.ev(`[...document.querySelectorAll('#vibeFilters button')].find((b) => b.textContent.trim() === 'Cinematic').click()`);
await sleep(200);
ok((await snd.ev(`document.querySelectorAll('#list > li').length`)) === 1, 'Vibe filter narrows Sounds list cleanly');

// Open Paste YouTube URL drawer, submit invalid URL -> inline error, Esc closes it
await snd.ev(`document.querySelector('#pasteYt').click()`);
await sleep(150);
await snd.ev(`(() => { const i = document.querySelector('#pasteUrl'); i.value = 'not-a-link'; document.querySelector('#pasteDrawer').requestSubmit(); })()`);
await sleep(300);
const pasteErr = await snd.ev(`document.querySelector('#pasteStatus').textContent.trim()`);
ok(/YouTube/i.test(pasteErr), 'Paste YouTube URL shows inline validation error: ' + pasteErr);
await snd.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`);
await sleep(150);
ok(await snd.ev(`document.querySelector('#pasteDrawer').hidden`), 'Esc closes Paste YouTube URL drawer');

// ---- 4. Settings: inline folder error, diagnostics log, Backup & transfer round-trip ----
await set({ pinpickLog: [{ at: new Date().toISOString(), event: 'saved', detail: '3 of 3' }] });
const opt = await b.tab(`chrome-extension://${b.id}/options.html`, 900, 960);
await b.call('Target.activateTarget', { targetId: opt.id });
await sleep(600);
await b.shot(opt, D + '/options-v119.jpg');

const optCheck = await opt.ev(`JSON.stringify({
  navLinks: document.querySelectorAll('.nav a').length,
  folderErrorExists: !!document.getElementById('folderError'),
  diagRows: document.querySelectorAll('#diagList .diag-row').length,
})`).then(JSON.parse);
ok(optCheck.navLinks === 3 && optCheck.folderErrorExists && optCheck.diagRows >= 1, 'Settings top nav, inline folder warning, and diagnostics log rendered');

// Trigger folder error without alert() by temporarily removing showDirectoryPicker
await opt.ev(`(() => { const old = window.showDirectoryPicker; window.showDirectoryPicker = undefined; document.getElementById('choose').click(); window.showDirectoryPicker = old; })()`);
await sleep(150);
const fErr = await opt.ev(`!document.getElementById('folderError').hidden && /pick a folder/i.test(document.getElementById('folderError').textContent)`);
ok(fErr, 'Settings folder picker failure shows inline error instead of alert()');

// Backup export -> clear -> import round-trip (including pinpickHistory)
const backupJson = await opt.ev(`(async () => {
  const was = URL.createObjectURL;
  let blob;
  URL.createObjectURL = (b) => { blob = b; return was.call(URL, b); };
  document.getElementById('exportBackup').click();
  await new Promise((r) => setTimeout(r, 250));
  URL.createObjectURL = was;
  return blob ? await blob.text() : '';
})()`);
const parsed = JSON.parse(backupJson || '{}');
ok(parsed.pinpickBackup === 1 && Array.isArray(parsed.pinpickHistory) && parsed.pinpickHistory.length === 3, 'Backup export includes pinpickHistory (3 items)');

await set({ pinpickSounds: [], pinpickHistory: [] });
await sleep(200);
await opt.ev(`(async () => {
  const dt = new DataTransfer();
  dt.items.add(new File([${JSON.stringify(backupJson)}], 'pinpick-backup.json', { type: 'application/json' }));
  const input = document.getElementById('importFile');
  input.files = dt.files;
  input.dispatchEvent(new Event('change'));
})()`);
await sleep(400);
const restoredSounds = await get('pinpickSounds');
const restoredHistory = await get('pinpickHistory');
ok(restoredSounds.length === 2 && restoredHistory.length === 3, 'Backup import restores sounds and history cleanly');

process.exit(0);
