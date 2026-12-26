// YouTube: format selection and naming, the fixture page, the format menu, settings, and MP3 encoding.
// The page and player answer are local fixtures, so this doesn't depend on YouTube being reachable.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { start, ok, sleep, R } from './common.mjs';

const [,, D, port] = process.argv;
const root = new URL('../', import.meta.url).pathname;
await import(pathToFileURL(root + 'sites/youtube-formats.js'));
const Y = globalThis.PinpickYouTube;
const N = eval(fs.readFileSync(root + 'names.js', 'utf8') + ';PinpickNames');

const video = (height, itag, adaptive = true, mime = 'video/mp4; codecs="avc1.640028"', bitrate = 4000000) => ({ itag, url: `https://media.example/${itag}.mp4`, mimeType: mime, height, bitrate });
const audio = (itag = 140, bitrate = 130000, mime = 'audio/mp4; codecs="mp4a.40.2"') => ({ itag, url: `https://media.example/${itag}.m4a`, mimeType: mime, bitrate });
const info = {
  playabilityStatus: { status: 'OK' },
  videoDetails: { title: 'Fixture player title', author: 'Fixture Author', lengthSeconds: '4' },
  streamingData: {
    formats: [video(360, 18, false, 'video/mp4; codecs="avc1.42001E, mp4a.40.2"', 300000)],
    adaptiveFormats: [video(2160, 401, true, 'video/mp4; codecs="av01.0.12M.08"', 17000000), video(1080, 399, true, 'video/mp4; codecs="av01.0.08M.08"', 1500000), video(1080, 137), video(720, 136, true, undefined, 1000000), video(480, 135, true, undefined, 650000), video(360, 134, true, undefined, 400000), audio(), audio(251, 140000, 'audio/webm; codecs="opus"')],
  },
};

// ---- Formats and names (Node, no network) ----
ok(Y.videoIdOf('https://www.youtube.com/watch?v=AAAAAAAAAAA') === 'AAAAAAAAAAA', 'video id: watch');
ok(Y.videoIdOf('https://www.youtube.com/shorts/BBBBBBBBBBB') === 'BBBBBBBBBBB' && Y.videoIdOf('https://youtu.be/CCCCCCCCCCC') === 'CCCCCCCCCCC', 'video id: Shorts and youtu.be');
ok(Y.videoIdOf('https://www.youtube.com/live/DDDDDDDDDDD') === 'DDDDDDDDDDD' && Y.videoIdOf('https://www.youtube.com/embed/EEEEEEEEEEE') === 'EEEEEEEEEEE', 'video id: live and embed');
ok(Y.videoIdOf({ videoId: 'FFFFFFFFFFF' }) === 'FFFFFFFFFFF' && Y.videoIdOf('not a video') === '', 'video id: item and invalid');
ok(Y.streams(info).length === 9 && Y.streams(info).filter((f) => f.adaptive).length === 8, 'streams keeps progressive and adaptive formats');
ok(Y.details(info).title === 'Fixture player title' && Y.details(info).author === 'Fixture Author' && Y.details(info).seconds === 4, 'player details');
ok(Y.pickAudio(info).itag === 140, 'MP3 prefers M4A sound over a slightly larger Opus stream');
const max = Y.pickMp4(info, 'max');
ok(max.kind === 'mux' && max.height === 2160 && max.itag === 401 && max.audioItag === 140, 'max quality is 4K with sound');
ok(max.fallback && max.fallback.kind === 'video' && max.fallback.itag === 18, 'mux has a progressive fallback');
for (const [q, height, itag] of [['1080', 1080, 137], ['720', 720, 136], ['480', 480, 135], ['360', 360, 134]]) {
  const p = Y.pickMp4(info, q);
  ok(p.kind === 'mux' && p.height === height && p.itag === itag, `quality cap ${q} picks ${height}p`);
}
ok(Y.pickMp4(info, '1080').itag === 137, 'same-height tie prefers H.264 over AV1');
const compatMax = Y.pickMp4(info, 'max', { compatible: true });
ok(compatMax.kind === 'mux' && compatMax.height === 1080 && compatMax.itag === 137, 'compatible mode picks 1080p H.264 instead of 4K AV1');
const verticalShort = {
  streamingData: {
    adaptiveFormats: [
      { itag: 401, url: 'https://media.example/401.mp4', mimeType: 'video/mp4; codecs="av01.0.12M.08"', width: 2160, height: 3840, bitrate: 15000000 },
      { itag: 137, url: 'https://media.example/137.mp4', mimeType: 'video/mp4; codecs="avc1.640028"', width: 1080, height: 1920, bitrate: 3500000 },
      { itag: 135, url: 'https://media.example/135.mp4', mimeType: 'video/mp4; codecs="avc1.4D401F"', width: 480, height: 854, bitrate: 900000 },
      audio(),
    ],
  },
};
ok(Y.pickMp4(verticalShort, '1080').itag === 137 && Y.pickMp4(verticalShort, '1080').height === 1080, 'vertical 1080x1920 Short matches 1080p cap by short side');
ok(Y.pickMp4(verticalShort, 'max', { compatible: true }).itag === 137, 'vertical Short in compatible mode picks 1080p H.264');
const oversized4k = {
  streamingData: {
    adaptiveFormats: [
      { itag: 401, url: 'https://media.example/401.mp4?clen=620000000', mimeType: 'video/mp4; codecs="av01.0.12M.08"', width: 3840, height: 2160, bitrate: 17000000, contentLength: '620000000' },
      { itag: 137, url: 'https://media.example/137.mp4?clen=90000000', mimeType: 'video/mp4; codecs="avc1.640028"', width: 1920, height: 1080, bitrate: 4000000, contentLength: '90000000' },
      { ...audio(), contentLength: '10000000' },
    ],
  },
};
ok(Y.pickMp4(oversized4k, 'max', { maxBytes: 550 * 1024 * 1024 }).itag === 137, 'oversized >550 MB 4K stream steps down automatically instead of failing');
ok(Y.pickMp4(info, '240').height === 360, 'with nothing under the cap, use the closest stream above it');
ok(Y.pickMp4({ streamingData: { formats: info.streamingData.formats, adaptiveFormats: [video(1080, 137)] } }, 'max').kind === 'video', 'without separate sound, use progressive MP4');
ok(Y.pickMp4({ streamingData: { adaptiveFormats: [video(1080, 137)] } }, 'max').kind === 'silent', 'without sound or progressive MP4, save silent video');
ok(Y.pickMp4({ streamingData: { adaptiveFormats: [video(1080, 137), audio(251, 140000, 'audio/webm; codecs="opus"')] } }, 'max').kind === 'silent', 'Opus alone is not muxed into MP4');
ok(Y.pickAudio({ streamingData: { adaptiveFormats: [audio(251, 140000, 'audio/webm; codecs="opus"')] } }).itag === 251, 'MP3 can fall back to Opus');

const withPlayer = async (data) => {
  Y.clearCache();
  Y.setTransport(async () => data);
  return Y.player('AAAAAAAAAAA');
};
ok((await withPlayer(info)).videoDetails.title === 'Fixture player title', 'player accepts a playable answer');
const seen = [];
Y.clearCache();
Y.setTransport(async (id, body, ctx) => {
  seen.push({ client: JSON.parse(body).context.client.clientName, id: ctx.headers['x-youtube-client-name'], credentials: ctx.credentials });
  return info;
});
const first = await Y.player('AAAAAAAAAAA');
ok(seen.length === 1 && seen[0].client === 'VISIONOS' && seen[0].id === '101' && seen[0].credentials === 'omit' && Y.clientOf(first) === 'VISIONOS', 'player starts with VISIONOS without cookies');

// Ordered client fallback: VISIONOS failure falls back to IOS_PRODUCER, then ANDROID_VR.
const order = [];
Y.clearCache();
Y.setTransport(async (_id, body, ctx) => {
  const client = JSON.parse(body).context.client.clientName;
  order.push({ client, credentials: ctx.credentials });
  if (client === 'VISIONOS') return { playabilityStatus: { status: 'UNPLAYABLE', reason: 'This video is not available' } };
  if (client === 'IOS_PRODUCER') return { playabilityStatus: { status: 'OK' }, streamingData: { adaptiveFormats: [{ itag: 137 }] } }; // SABR-only, no URLs
  return info;
});
const fellBack = await Y.player('BBBBBBBBBBB');
ok(order.map((x) => x.client).join(',') === 'VISIONOS,IOS_PRODUCER,ANDROID_VR' && order.every((x) => x.credentials === 'omit') && Y.clientOf(fellBack) === 'ANDROID_VR', 'player falls back across clients when unplayable or without URLs');

// skipClients bypasses a cached client (used after a 403 stream error).
const skipOrder = [];
Y.clearCache();
Y.setTransport(async (_id, body) => {
  const client = JSON.parse(body).context.client.clientName;
  skipOrder.push(client);
  return info;
});
await Y.player('CCCCCCCCCCC');
const retried = await Y.player('CCCCCCCCCCC', { skipClients: ['VISIONOS'] });
ok(skipOrder.join(',') === 'VISIONOS,IOS_PRODUCER' && Y.clientOf(retried) === 'IOS_PRODUCER', 'skipClients switches past a cached client');

// Live/upcoming videos stop on the first client without trying the rest.
let liveCalls = 0;
Y.clearCache();
Y.setTransport(async () => { liveCalls++; return { playabilityStatus: { status: 'OK' }, videoDetails: { isLive: true }, streamingData: info.streamingData }; });
try { await Y.player('DDDDDDDDDDD'); } catch (_) {}
ok(liveCalls === 1, 'live video rejects immediately without trying fallback clients');

// prefer: 'IOS_PRODUCER' and markRefused('VISIONOS') put IOS_PRODUCER first.
const prefSeen = [];
Y.clearCache();
Y.setTransport(async (_id, body) => { prefSeen.push(JSON.parse(body).context.client.clientName); return info; });
await Y.player('EEEEEEEEEEE', { prefer: 'IOS_PRODUCER' });
Y.clearCache();
Y.markRefused('VISIONOS');
await Y.player('FFFFFFFFFFF');
ok(prefSeen.join(',') === 'IOS_PRODUCER,IOS_PRODUCER', 'prefer and markRefused route straight to IOS_PRODUCER');
Y.clearCache();

// YouTube search extraction and smart song match ranking.
const rawSearch = {
  contents: [
    { videoRenderer: { videoId: '11111111111', title: { runs: [{ text: 'Take On Me (Slowed + Reverb 1 Hour)' }] }, ownerText: { runs: [{ text: 'Vibes' }] }, lengthText: { simpleText: '1:00:00' } } },
    { videoRenderer: { videoId: '22222222222', title: { simpleText: 'Take On Me' }, ownerText: { simpleText: 'a-ha - Topic' }, lengthText: { simpleText: '3:48' } } },
    { videoRenderer: { videoId: '33333333333', title: { simpleText: 'Take On Me Live Cover' }, ownerText: { simpleText: 'Random' }, lengthText: { simpleText: '4:50' } } },
    { videoRenderer: { videoId: '44444444444', title: { simpleText: 'Live stream' }, ownerText: { simpleText: 'Live' } } }, // no lengthText -> skipped
  ],
};
const parsedSearch = Y.extractSearchResults(rawSearch);
const ranked = Y.rankSongMatches(parsedSearch, { title: 'Take On Me', artist: 'a-ha', ms: 227000 });
ok(parsedSearch.length === 3 && ranked[0].id === '22222222222' && ranked[ranked.length - 1].id === '11111111111', 'song ranking puts Topic + exact duration first and sinks slowed/1h loops');

for (const [data, want, label] of [
  [{ playabilityStatus: { status: 'ERROR', reason: 'This video is unavailable' } }, /unavailable/, 'unplayable error'],
  [{ playabilityStatus: { status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm your age' } }, /age/, 'age-restricted error'],
  [{ playabilityStatus: { status: 'OK' }, videoDetails: { isLive: true }, streamingData: info.streamingData }, /Live streams/, 'live stream rejected'],
  [{ playabilityStatus: { status: 'OK' }, videoDetails: { isUpcoming: true }, streamingData: info.streamingData }, /started yet/, 'upcoming stream rejected'],
]) {
  let message = '';
  try { await withPlayer(data); } catch (err) { message = err.message; }
  ok(want.test(message), label + ': ' + message);
}
Y.setTransport(null);
ok(N.nameFor({ site: 'youtube', title: 'My Video / Test: Part 2' }).includes('My Video') && !N.nameFor({ site: 'youtube', title: 'My Video / Test: Part 2' }).includes('/'), 'YouTube file name is cleaned');
ok(N.nameFor({ site: 'youtube', title: '', videoId: 'AAAAAAAAAAA' }) === 'Video AAAAAAAAAAA', 'YouTube file name has an id fallback');
ok(N.nameFor({ site: 'youtube', title: 'A title that is long enough to need shortening at a word boundary without leaving a dangling word' }).length <= 60, 'YouTube names are shortened cleanly');

// ---- Browser fixture ----
const t = await start(D, port, 'https://www.youtube.com/results?search_query=fixture');
const tabId = async () => (await t.b.sw.ev(`chrome.tabs.query({url:'*://*.youtube.com/*'}).then(ts => ts[0].id)`));
const site = async (expression) => JSON.parse(await t.b.sw.ev(`(async () => { const r = await chrome.scripting.executeScript({ target: { tabId: ${await tabId()} }, func: () => (${expression}) }); return JSON.stringify(r[0].result); })()`));
const tileIds = () => t.p.ev(`JSON.stringify([...document.querySelectorAll('[data-pinpick-id]')].map(x => x.getAttribute('data-pinpick-id')))`).then(JSON.parse);
const fmt = () => t.p.ev(`${R}.querySelector('[data-act=format] .fname').textContent`);
const settings = () => t.get('pinpickSettings');

await t.click('[data-act=start]'); await sleep(800);
const ids = await tileIds();
ok(ids.length === 5 && ['AAAAAAAAAAA', 'BBBBBBBBBBB', 'CCCCCCCCCCC', 'DDDDDDDDDDD', 'IIIIIIIIIII'].every((id) => ids.includes('yt-' + id)), 'cards found: watch, lockup, Shorts (v1 and v2) and playlist row');
ok(!ids.some((id) => /EEEEEEEEEEE|GGGGGGGGGGG|FFFFFFFFFFF|HHHHHHHHHHH/.test(id)), 'ads, mixes and playlists are not pickable');

// Hovering a Shorts card in select mode must not trigger YouTube's inline preview overlay or steal clicks.
const shortRect = await t.p.ev(`(() => { const r = document.querySelector('#short-v2 ytm-shorts-lockup-view-model').getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + 80) }); })()`).then(JSON.parse);
await t.p.P('Input.dispatchMouseEvent', { type: 'mouseMoved', x: shortRect.x, y: shortRect.y });
await sleep(250);
const hoverCheck = await t.p.ev(`JSON.stringify({ hits: window.__ytPreviewHits, active: document.querySelector('ytd-video-preview').classList.contains('ytdVideoPreviewActive'), display: getComputedStyle(document.querySelector('ytd-video-preview')).display })`).then(JSON.parse);
ok(hoverCheck.hits === 0 && !hoverCheck.active && hoverCheck.display === 'none', 'hovering a Short in select mode does not wake YouTube inline preview');
// Even if YouTube's preview overlay is forced active (e.g. already open before select mode), CSS hides it and clicks select the Short.
await t.p.ev(`(() => { const p = document.querySelector('ytd-video-preview'); const r = document.querySelector('#short-v2').getBoundingClientRect(); Object.assign(p.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' }); p.classList.add('ytdVideoPreviewActive'); })()`);
await t.p.P('Input.dispatchMouseEvent', { type: 'mousePressed', x: shortRect.x, y: shortRect.y, button: 'left', clickCount: 1 });
await t.p.P('Input.dispatchMouseEvent', { type: 'mouseReleased', x: shortRect.x, y: shortRect.y, button: 'left', clickCount: 1 });
await sleep(300);
ok((await t.get('pinpickTray')).some((i) => i.videoId === 'IIIIIIIIIII') && (await t.p.ev(`window.__ytPreviewNavigated`)) === 0, 'clicking a hovered Short selects it instead of opening YouTube preview link');
// Deselect it so Select all below exercises the full tray selection cleanly.
await t.p.P('Input.dispatchMouseEvent', { type: 'mousePressed', x: shortRect.x, y: shortRect.y, button: 'left', clickCount: 1 });
await t.p.P('Input.dispatchMouseEvent', { type: 'mouseReleased', x: shortRect.x, y: shortRect.y, button: 'left', clickCount: 1 });
await sleep(250);

ok(await t.p.ev(`${R}.querySelector('[data-act=format]').hidden`) === false, 'format chip shows in YouTube select mode');
ok(await t.p.ev(`${R}.querySelector('[data-act=addpin]').hidden`) === true, 'no Add this video on search');
await t.click('[data-act=all]'); await sleep(700);
let tray = await t.get('pinpickTray');
ok(tray.length === 5 && tray.every((i) => i.site === 'youtube' && i.isVideo && i.videoId && i.src.includes('i.ytimg.com')), 'five YouTube picks with thumbnails');
ok(tray.find((i) => i.videoId === 'AAAAAAAAAAA').title === 'Normal fixture video' && tray.find((i) => i.videoId === 'AAAAAAAAAAA').handle === 'normal', 'normal card title and channel');
ok(tray.find((i) => i.videoId === 'BBBBBBBBBBB').title === 'Lockup fixture video' && tray.find((i) => i.videoId === 'BBBBBBBBBBB').channel === 'Lockup channel', 'lockup title and channel');
ok(tray.find((i) => i.videoId === 'CCCCCCCCCCC').title === 'Short fixture video', 'Shorts title');
ok(tray.find((i) => i.videoId === 'IIIIIIIIIII').title === 'Home shelf Short', 'Home shelf Shorts v2 title');
ok(tray.find((i) => i.videoId === 'DDDDDDDDDDD').title === 'Playlist row fixture', 'playlist row title');
ok((await site(`PinpickSite.topicFromUrl('https://www.youtube.com/results?search_query=cats')`)) === 'cats', 'topic: search');
ok((await site(`PinpickSite.topicFromUrl('https://www.youtube.com/@fixture/videos')`)) === '@fixture', 'topic: channel');
ok((await site(`PinpickSite.topicFromUrl('https://www.youtube.com/feed/subscriptions')`)) === 'Subscriptions', 'topic: feed');
ok((await site(`PinpickSite.topicFromUrl('https://www.youtube.com/watch?v=AAAAAAAAAAA')`)) === null, 'topic: watch keeps the previous one');

await t.click('[data-act=format]'); await sleep(200);
ok(await t.p.ev(`!${R}.querySelector('.fpop').hidden`), 'format popover opens');
await t.click('[data-act=dest]'); await sleep(150);
ok(await t.p.ev(`${R}.querySelector('.fpop').hidden && !${R}.querySelector('.cpop').hidden`), 'destination closes format popover');
await t.click('[data-act=format]'); await sleep(150);
await t.click('.count'); await sleep(150);
ok(await t.p.ev(`${R}.querySelector('.fpop').hidden && !${R}.querySelector('.tpop').hidden`), 'Your picks closes format popover');
await t.click('[data-act=format]'); await sleep(150);
ok(await t.p.ev(`${R}.querySelector('.tpop').hidden && !${R}.querySelector('.fpop').hidden`), 'format popover closes Your picks');
await t.p.ev(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`); await sleep(150);
ok(await t.p.ev(`${R}.querySelector('.fpop').hidden && document.documentElement.classList.contains('pinpick-on') && ${R}.activeElement?.dataset.act === 'format'`), 'Escape closes format popover, keeps select mode and returns focus');
await t.click('[data-act=format]'); await sleep(150);
await t.p.ev(`window.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`); await sleep(150);
ok(await t.p.ev(`${R}.querySelector('.fpop').hidden`), 'clicking outside closes format popover');

await t.click('[data-act=format]'); await sleep(150);
ok(await t.p.ev(`${R}.querySelector('.ytcompat').getAttribute('aria-checked') === 'true'`), 'QuickTime-friendly H.264 defaults on');
await t.p.ev(`${R}.querySelector('.vquals [data-q="2160"]').click()`); await sleep(350);
ok((await settings()).ytVideoQuality === '2160' && (await settings()).ytCompatible === false && (await fmt()) === 'MP4 4K', 'picking 4K switches QuickTime-friendly off');
await t.p.ev(`${R}.querySelector('.ytcompat').click()`); await sleep(350);
ok((await settings()).ytCompatible === true && (await settings()).ytVideoQuality === 'max' && (await fmt()) === 'MP4 Max', 'turning QuickTime-friendly back on resets 4K to Max');
await t.p.ev(`${R}.querySelector('.vquals [data-q="1080"]').click()`); await sleep(350);
ok((await settings()).ytVideoQuality === '1080' && (await fmt()) === 'MP4 1080p', 'MP4 quality saves and updates the chip');
await t.p.ev(`${R}.querySelector('.fmts [data-fmt="mp3"]').click()`); await sleep(350);
ok((await settings()).ytFormat === 'mp3' && (await fmt()) === 'MP3 320k' && await t.p.ev(`${R}.querySelector('.fsec[data-sec="video"]').hidden && !${R}.querySelector('.fsec[data-sec="audio"]').hidden`), 'switch to MP3 shows audio quality');
await t.p.ev(`${R}.querySelector('.aquals [data-q="128"]').click()`); await sleep(350);
ok((await settings()).ytAudioQuality === '128' && (await fmt()) === 'MP3 128k', 'MP3 bitrate saves and updates the chip');
await t.b.shot(t.p, D + '/youtube-format.jpg');
ok(await t.opt.ev(`$('siteYouTube').checked && !$('nameCardYouTube').hidden && $('rootYouTube').value === 'YouTube'`), 'YouTube settings card is visible');
ok(await t.opt.ev(`document.querySelector('input[name="ytFormat"][value="mp3"]').checked && document.querySelector('input[name="ytVideoQuality"][value="1080"]').checked && document.querySelector('input[name="ytAudioQuality"][value="128"]').checked && !$('ytAudioQualityRow').hidden`), 'settings reflects bar format and quality');
await t.opt.ev(`(() => { const i = $('rootYouTube'); i.value = 'Music/YouTube'; i.dispatchEvent(new Event('blur')); })()`); await sleep(500);
ok((await settings()).rootYouTube === 'Music/YouTube', 'YouTube folder name saves immediately');
await t.opt.ev(`$('resetYouTube').click()`); await sleep(400);
ok((await settings()).rootYouTube === 'YouTube', 'YouTube folder name resets');
await t.opt.ev(`document.querySelector('input[name="ytVideoQuality"][value="720"]').click()`); await sleep(400);
ok((await settings()).ytVideoQuality === '720' && (await fmt()) === 'MP3 128k', 'settings quality change syncs back to the bar without changing format');

// The player request goes through the YouTube tab, omitting cookies and forwarding client headers.
const fetchCheck = await site(`(async () => {
  const realFetch = window.fetch;
  let seen = null;
  window.fetch = async (url, opts) => {
    seen = { url, credentials: opts.credentials, headers: opts.headers, body: opts.body };
    return new Response(JSON.stringify({ playabilityStatus: { status: 'OK' }, videoDetails: { title: 'Spy' }, streamingData: { formats: [] } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const res = await PinpickSite.fetchPlayer({ body: JSON.stringify({ context: { client: { clientName: 'VISIONOS' } } }), headers: { 'x-youtube-client-name': '101' } });
    return { ok: res.ok, seen };
  } finally {
    window.fetch = realFetch;
  }
})()`);
ok(fetchCheck && fetchCheck.ok && fetchCheck.seen.credentials === 'omit' && fetchCheck.seen.headers['x-youtube-client-name'] === '101', 'fetchPlayer omits credentials and forwards client headers');
const player = await t.b.sw.ev(`chrome.tabs.sendMessage(${await tabId()}, { type: 'pinpick:yt-player', videoId: 'AAAAAAAAAAA', body: '{}', credentials: 'omit' })`);
ok(player && player.ok && player.data.playabilityStatus.status === 'OK' && player.data.videoDetails.title === 'Fixture player title', 'pinpick:yt-player returns the player answer');
await t.b.sw.ev(`PinpickYouTube.clearCache()`);
const warmed = await t.b.sw.ev(`(async () => { const items = [{ site: 'youtube', videoId: 'AAAAAAAAAAA' }]; await readyYouTube(items, ${await tabId()}); return items[0]; })()`);
ok(warmed.title === 'Fixture player title' && warmed.channel === 'Fixture Author' && warmed.handle === 'Fixture Author', 'readyYouTube fills missing title, channel and handle');
const loggedErr = await t.b.sw.ev(`(async () => {
  const realPlayer = PinpickYouTube.player;
  PinpickYouTube.player = async () => { throw new Error('YouTube answered HTTP 400'); };
  try {
    await readyYouTube([{ site: 'youtube', videoId: 'ZZZZZZZZZZZ' }], null);
  } finally {
    PinpickYouTube.player = realPlayer;
  }
  await new Promise((r) => setTimeout(r, 80));
  const { pinpickLog = [] } = await chrome.storage.local.get('pinpickLog');
  return pinpickLog.findLast((e) => e.event === 'youtube');
})()`);
ok(loggedErr && loggedErr.event === 'youtube' && /HTTP 400/.test(loggedErr.detail), 'readyYouTube logs the actual error reason in pinpickLog');
const thumb = await site(`chrome.runtime.sendMessage({ type: 'pinpick:thumb', url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg' })`);
ok(thumb && thumb.data && thumb.data.startsWith('data:image/'), 'YouTube thumbnail works through pinpick:thumb from another site');

// Offscreen MP3: a tiny real WAV fixture, encoded by the vendored WebAssembly under MV3's CSP.
function wav(channels) {
  const rate = 44100, frames = Math.floor(rate * 0.12), bytes = 44 + frames * channels * 2;
  const b = Buffer.alloc(bytes);
  b.write('RIFF', 0); b.writeUInt32LE(bytes - 8, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(channels, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * channels * 2, 28); b.writeUInt16LE(channels * 2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(frames * channels * 2, 40);
  for (let i = 0; i < frames; i++) for (let c = 0; c < channels; c++) b.writeInt16LE(Math.round(Math.sin(i / 20) * 12000), 44 + (i * channels + c) * 2);
  return 'data:audio/wav;base64,' + b.toString('base64');
}
await t.b.sw.ev('ensureOffscreen()');
const offTarget = (await t.b.call('Target.getTargets')).targetInfos.find((x) => x.url.endsWith('/offscreen.html'));
ok(!!offTarget, 'offscreen page opens');
const off = await t.b.at(offTarget.targetId);
const mp3Message = (url, bitrate = 128, meta = undefined) => t.b.sw.ev(`chrome.runtime.sendMessage({ target: 'pinpick-offscreen', type: 'mp3', url: ${JSON.stringify(url)}, bitrate: ${bitrate}, meta: ${JSON.stringify(meta)} })`);
const taggedRes = await mp3Message(wav(2), 192, { title: 'Take On Me', artist: 'a-ha', album: 'Hunting High and Low' });
const tagCheck = await off.ev(`(async () => {
  const b = new Uint8Array(await (await fetch(${JSON.stringify(taggedRes.url)})).arrayBuffer());
  const head = String.fromCharCode(b[0], b[1], b[2]);
  const tagSize = ((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f);
  const ascii = Array.from(b.subarray(0, 10 + tagSize)).map((c) => (c >= 32 && c < 127 ? String.fromCharCode(c) : '')).join('');
  const mp3At = 10 + tagSize;
  return { head, ver: b[3], hasFrames: ascii.includes('TIT2') && ascii.includes('TPE1') && ascii.includes('TALB'), sync: b[mp3At] === 255 && (b[mp3At + 1] & 224) === 224 };
})()`);
ok(tagCheck && tagCheck.head === 'ID3' && tagCheck.ver === 3 && tagCheck.hasFrames && tagCheck.sync, 'MP3 writes valid ID3v2.3 title, artist and album tags before the audio frames');
const stereoDecode = await off.ev(`(async () => { const r = await fetch(${JSON.stringify(wav(2))}); const bytes = await (await r.blob()).arrayBuffer(); const a = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(bytes); return a.numberOfChannels; })()`);
ok(stereoDecode === 2, 'stereo decoding keeps both channels');
for (const channels of [1, 2]) {
  const res = await mp3Message(wav(channels));
  ok(res && res.ok && res.size > 0 && res.url.startsWith('blob:'), `MP3 encodes ${channels === 1 ? 'mono' : 'stereo'} audio`);
  const check = await off.ev(`(async () => { const r = await fetch(${JSON.stringify(res.url)}); const b = new Uint8Array(await r.arrayBuffer()); return { type: r.headers.get('content-type'), size: b.length, sync: b[0] === 255 && (b[1] & 224) === 224 }; })()`);
  ok(check && check.size > 0 && check.sync && check.type === 'audio/mpeg', `valid MP3 blob for ${channels === 1 ? 'mono' : 'stereo'}`);
}
for (const bitrate of [128, 192, 256, 320]) {
  const res = await mp3Message(wav(1), bitrate);
  ok(res && res.ok && res.size > 0, `MP3 bitrate ${bitrate} produces a file`);
}
for (const [label, url] of [['empty', 'data:audio/wav;base64,'], ['not audio', 'data:audio/wav;base64,bm90LWF1ZGlv']]) {
  const res = await mp3Message(url);
  ok(res && !res.ok && res.error, `MP3 reports ${label} input cleanly`);
}
await off.ev(`URL.__revoked = []; const oldRevoke = URL.revokeObjectURL; URL.revokeObjectURL = (u) => { URL.__revoked.push(u); oldRevoke.call(URL, u); }`);
const done = await mp3Message(wav(2));
const dl = await t.b.sw.ev(`(async () => { const id = await chrome.downloads.download({ url: ${JSON.stringify(done.url)}, filename: 'YouTube test/01 tone.mp3', saveAs: false }); blobDownloads.set(id, ${JSON.stringify(done.url)}); await waitForDownload(id); return id; })()`);
await sleep(250);
ok(fs.existsSync(D + '/dl/YouTube test/01 tone.mp3') && fs.statSync(D + '/dl/YouTube test/01 tone.mp3').size > 0, 'MP3 downloads to disk');
ok(await off.ev(`URL.__revoked.includes(${JSON.stringify(done.url)})`), 'blob URL is revoked after download');

// A YouTube pick is still visible, with its picture, on another site.
const other = await t.b.tab('https://www.pinterest.com/ideas/?q=ui%20animation'); await sleep(3500);
ok(await other.ev(`!${R}.querySelector('[data-act=format]').hidden && /5.*YouTube/.test(${R}.querySelector('.count').textContent)`), 'format chip and YouTube source show on another site');
await other.ev(`${R}.querySelector('.count').click()`);
let groups;
for (let i = 0; i < 32; i++) {
  groups = await other.ev(`JSON.stringify({ groups: [...${R}.querySelectorAll('.where')].map(x => x.textContent), imgs: [...${R}.querySelectorAll('.tpick img')].map(i => i.naturalWidth > 0) })`).then(JSON.parse);
  if (groups.imgs.length === 5 && groups.imgs.every(Boolean)) break;
  await sleep(250);
}
ok(groups.groups.some((g) => /YouTube/.test(g)) && groups.imgs.length === 5 && groups.imgs.every(Boolean), 'Your picks shows YouTube thumbnails on another site');
await t.b.shot(other, D + '/youtube-cross-site.jpg');

// Add the video on its own watch page.
await t.p.P('Page.navigate', { url: 'https://www.youtube.com/watch?v=ZZZZZZZZZZZ' }); await sleep(800);
ok((await site('PinpickSite.pageId()')) === 'yt-ZZZZZZZZZZZ', 'watch page has the current video id');
await t.click('[data-act=addpin]');
let added = null;
for (let i = 0; i < 24 && !added; i++) {
  tray = await t.get('pinpickTray');
  added = tray.find((i) => i.id === 'yt-ZZZZZZZZZZZ' && i.title === 'Watch fixture title' && i.handle === 'fixture') || null;
  if (!added) await sleep(250);
}
ok(!!added, 'Add this video describes the watch page');

// Busy state disables the format chip (and leaves the menu closed).
await t.b.sw.ev(`(async () => { await chrome.scripting.executeScript({ target: { tabId: ${await tabId()} }, func: () => { chrome.runtime.sendMessage = () => new Promise(() => {}); } }); })()`);
await t.click('[data-act=download]'); await sleep(350);
ok(await t.p.ev(`${R}.querySelector('[data-act=format]').disabled && ${R}.querySelector('.bar').classList.contains('busy')`), 'format chip is disabled while saving');

// Saving falls back from adaptive mux to progressive MP4, then to silent adaptive video.
const media = { kind: 'videoMux', url: 'https://media.example/adaptive.mp4', audioUrl: 'https://media.example/audio.m4a', fallback: { kind: 'video', url: 'https://media.example/progressive.mp4', ext: 'mp4' } };
const item = { site: 'youtube', title: 'Fallback fixture', videoId: 'AAAAAAAAAAA', dir: 'YouTube', label: 'fixture', topic: 'fixture', n: 1, width: 2, flat: false, useFolder: false, parts: [], onBytes: () => {} };

// Stream HTTP 403 on one client falls back to the next client before downgrading or failing.
const clientFallbackResult = await t.b.sw.ev(`(async () => {
  const seen = [];
  resolveYouTube = async (_item, skip = []) => {
    const client = skip.includes('VISIONOS') ? 'IOS_PRODUCER' : 'VISIONOS';
    seen.push(client);
    return { kind: 'videoMux', url: 'https://media.example/' + client + '.mp4', audioUrl: 'https://media.example/' + client + '.m4a', client };
  };
  muxToBlobUrl = async (url) => {
    if (url.includes('VISIONOS')) throw new Error('HTTP 403 for ' + url);
    return 'blob:ok';
  };
  chrome.downloads.download = async () => 201;
  waitForDownload = async (id) => id;
  landedInFolder = async () => true;
  const result = await saveOne(${JSON.stringify(item)});
  return { kind: result.kind, seen };
})()`);
ok(clientFallbackResult.kind === 'video' && clientFallbackResult.seen.join(',') === 'VISIONOS,IOS_PRODUCER', 'HTTP 403 on VISIONOS falls back to IOS_PRODUCER with sound intact');

// Chosen-folder save also switches clients on HTTP 403 instead of dropping to Downloads or silent.
const folderClientFallback = await t.b.sw.ev(`(async () => {
  const seen = [];
  resolveYouTube = async (_item, skip = []) => {
    const client = skip.includes('VISIONOS') ? 'IOS_PRODUCER' : 'VISIONOS';
    seen.push(client);
    return { kind: 'audioMp3', url: 'https://media.example/' + client + '.m4a', bitrate: 320, client };
  };
  ensureOffscreen = async () => {};
  askWithProgress = async (msg) => {
    if (msg.url.includes('VISIONOS')) return { ok: false, error: 'HTTP 403 for ' + msg.url };
    return { ok: true, path: 'chosen/YouTube/01 Fallback fixture.mp3' };
  };
  const result = await saveOne({ ...${JSON.stringify(item)}, useFolder: true });
  return { kind: result.kind, path: result.path, seen };
})()`);
ok(folderClientFallback.kind === 'mp3' && folderClientFallback.seen.join(',') === 'VISIONOS,IOS_PRODUCER', 'chosen-folder MP3 falls back to IOS_PRODUCER on HTTP 403');
const fallbackResult = await t.b.sw.ev(`(async () => {
  const urls = [];
  resolveYouTube = async () => (${JSON.stringify(media)});
  muxToBlobUrl = async () => { throw new Error('mux failed'); };
  chrome.downloads.download = async ({ url }) => { urls.push(url); return url.includes('progressive') ? 101 : 102; };
  waitForDownload = async (id) => { if (id === 101) throw new Error('progressive failed'); return id; };
  landedInFolder = async () => true;
  const result = await saveOne(${JSON.stringify(item)});
  return { kind: result.kind, urls };
})()`);
ok(fallbackResult.kind === 'videoSilent' && fallbackResult.urls.length === 2 && fallbackResult.urls[0].includes('progressive') && fallbackResult.urls[1].includes('adaptive'), 'failed progressive fallback still saves silent video');
const folderResult = await t.b.sw.ev(`(async () => {
  const urls = [];
  ensureOffscreen = async () => {};
  askWithProgress = async (msg) => { urls.push(msg.url); if (msg.audioUrl || msg.url.includes('progressive')) return { ok: false, error: 'failed' }; return { ok: true, path: 'chosen/YouTube/01 Fallback fixture.mp4' }; };
  const result = await saveToFolder({ ...${JSON.stringify(item)}, useFolder: true, leaf: '01 Fallback fixture' }, ${JSON.stringify(media)});
  return { kind: result.kind, urls };
})()`);
ok(folderResult.kind === 'videoSilent' && folderResult.urls.length === 3 && folderResult.urls[2].includes('adaptive'), 'chosen-folder save has the same progressive then silent fallback');

// saveAll closes a temporary YouTube tab even when the batch is empty.
const temp = await t.b.sw.ev(`(async () => {
  const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
  tempYouTubeTab = Promise.resolve(tab); tempYouTubeTabId = tab.id;
  await saveAll({ items: [] }, null);
  const after = await chrome.tabs.get(tab.id).catch(() => null);
  return { closed: !after };
})()`);
ok(temp.closed, 'temporary YouTube tab closes in saveAll finally');
const pendingTemp = await t.b.sw.ev(`(async () => {
  const tab = await chrome.tabs.create({ url: 'about:blank', active: false });
  tempYouTubeTab = new Promise((resolve) => setTimeout(() => { tempYouTubeTabId = tab.id; resolve(tab); }, 100));
  tempYouTubeTabId = null;
  await saveAll({ items: [] }, null);
  const after = await chrome.tabs.get(tab.id).catch(() => null);
  return { closed: !after };
})()`);
ok(pendingTemp.closed, 'a temporary tab still being created is closed too');
await t.opt.ev(`$('nameCardYouTube').scrollIntoView({ block: 'center' })`); await sleep(200);
await t.b.shot(t.opt, D + '/youtube-options.jpg');

// Sounds page: Get MP3 button + #get=<id> inline match drawer when YouTube is enabled.
await t.b.sw.ev(`chrome.storage.local.set({ pinpickSounds: [{ id: 's1', kind: 'song', title: 'Take On Me', artist: 'a-ha', url: 'https://www.instagram.com/reels/audio/s1/', savedAt: Date.now(), from: [{ link: 'https://www.instagram.com/p/abc/', handle: 'x', file: '01 reel', at: Date.now() }] }] })`);
const sp = await t.b.tab(`chrome-extension://${t.b.id}/sounds.html#get=s1`, 1000, 800);
await sleep(700);
ok(await sp.ev(`!!document.querySelector('.ytbox') && [...document.querySelectorAll('.acts button')].some((b) => b.textContent === 'Get MP3')`), 'Sounds page shows Get MP3 and opens #get=<id> drawer');
ok(await sp.ev(`!document.querySelector('#batchMp3').hidden && /Get 1 MP3/.test(document.querySelector('#batchMp3').textContent)`), 'Sounds toolbar shows Get missing MP3s batch button');
await t.b.shot(sp, D + '/youtube-sounds.jpg');

process.exit(0);
