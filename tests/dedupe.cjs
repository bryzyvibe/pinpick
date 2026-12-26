// Duplicate-protection key engine unit tests: node tests/dedupe.cjs <pinpick folder>
'use strict';
const path = require('node:path');
const src = path.resolve(process.argv[2] || '.');
const D = require(path.join(src, 'dedupe.js'));

let bad = 0;
const ok = (cond, label) => {
  if (cond) console.log('PASS ', label);
  else {
    bad++;
    console.log('FAIL ', label);
  }
};
const eq = (a, b, label) => {
  const pass = JSON.stringify(a) === JSON.stringify(b);
  if (pass) console.log('PASS ', label);
  else {
    bad++;
    console.log('FAIL ', label, 'got:', JSON.stringify(a), 'want:', JSON.stringify(b));
  }
};

// ---- 1. Pinterest: pinId + pinimg.com content hash repin matching ----
const pinHash = 'abcdef0123456789abcdef0123456789';
const pinItem = {
  id: '123456789',
  site: 'pinterest',
  link: 'https://www.pinterest.com/pin/123456789/',
  src: `https://i.pinimg.com/originals/ab/cd/ef/${pinHash}.jpg`,
};
eq(D.keysFor(pinItem), ['pin:123456789', `pinh:${pinHash}`], 'Pinterest produces both pin id and pinimg hash keys');

let idx = D.record({}, pinItem, {
  file: '01 Swiss Poster.jpg',
  folder: 'Pinterest Pins/Typography',
  at: 1700000000000,
  downloadId: 42,
});
const foundById = D.find(idx, { site: 'pinterest', link: 'https://pinterest.com/pin/123456789/' });
ok(foundById && foundById.file === '01 Swiss Poster.jpg' && foundById.downloadId === 42, 'Pinterest matches same pinId across URLs');

const foundRepin = D.find(idx, {
  id: '999888777',
  site: 'pinterest',
  link: 'https://www.pinterest.com/pin/999888777/',
  src: `https://i.pinimg.com/736x/ab/cd/ef/${pinHash}.jpg`,
});
ok(foundRepin && foundRepin.file === '01 Swiss Poster.jpg', 'Pinterest matches a different-pinId repin sharing the same pinimg hash');

const foundByHashId = D.find(idx, { id: `h-${pinHash}` });
ok(foundByHashId && foundByHashId.folder === 'Pinterest Pins/Typography', 'Pinterest matches hash-only h-<hash> tile id');

ok(
  D.find(idx, {
    id: '555444333',
    site: 'pinterest',
    src: 'https://i.pinimg.com/736x/00/11/22/00112233445566778899aabbccddeeff.jpg',
  }) === null,
  'Pinterest does not match an unrelated pin'
);

// ---- 2. Instagram: /p/, /reel/, grid ig-<code>, carousel ig-<code>-2, and igsound: separation ----
const igReel = { id: 'ig-DhQ29Qit7Zu', site: 'instagram', link: 'https://www.instagram.com/reel/DhQ29Qit7Zu/' };
eq(D.keysFor(igReel), ['ig:DhQ29Qit7Zu'], 'Instagram reel key is ig:<code>');
idx = D.record(idx, igReel, {
  file: '01 @studio – Motion reel.mp4',
  folder: 'Instagram/Reels',
  at: 1700000001000,
  kind: 'video',
});
ok(!!D.find(idx, { site: 'instagram', link: 'https://www.instagram.com/p/DhQ29Qit7Zu/' }), 'Instagram matches /p/<code>/');
ok(!!D.find(idx, { site: 'instagram', link: 'https://www.instagram.com/reel/DhQ29Qit7Zu/?igsh=abc' }), 'Instagram matches /reel/<code>/');
ok(!!D.find(idx, { id: 'ig-DhQ29Qit7Zu' }), 'Instagram matches grid id ig-<code>');
eq(D.keysFor({ id: 'ig-DhQ29Qit7Zu-2', site: 'instagram', code: 'DhQ29Qit7Zu', part: [2, 3] }), ['ig:DhQ29Qit7Zu#2'], 'Instagram carousel slide gets its own ig:<code>#<slide> key');
eq(D.keysFor({ id: 'ig-DhQ29Qit7Zu-2', site: 'instagram' }), ['ig:DhQ29Qit7Zu#2'], 'Instagram slide id ig-<code>-2 gets its own slide key');
ok(D.find(idx, { id: 'ig-DhQ29Qit7Zu-2', site: 'instagram' }) === null, 'Saving whole post does not collide with an unrecorded slide key');
ok(!!D.find(idx, { id: 'ig-DhQ29Qit7Zu', site: 'instagram' }, { wholePost: true }), 'wholePost option matches post key ig:<code>');
// A post's own code can end in "-12", which looks just like slide 12.
const dashed = { id: 'ig-DAbCdEfGh-12', site: 'instagram', code: 'DAbCdEfGh-12', link: 'https://www.instagram.com/p/DAbCdEfGh-12/' };
const { code: _code, ...dashedLinkOnly } = dashed;
eq(D.keysFor(dashed), ['ig:DAbCdEfGh-12'], 'a code ending in -12 is a post, not slide 12');
eq(D.keysFor(dashedLinkOnly), ['ig:DAbCdEfGh-12'], 'the link settles it when there is no code, as in Recent saves');
eq(D.keysFor({ ...dashed, id: 'ig-DAbCdEfGh-12-3' }), ['ig:DAbCdEfGh-12#3'], 'a slide of that post still gets its own key');
ok(!!D.find(D.record({}, dashed, { file: 'a.jpg' }), { id: dashed.id, site: 'instagram' }, { wholePost: true }), 'its tile shows the Saved badge');
const slideOnlyIdx = D.record({}, { id: 'ig-CAROUSEL01-1', site: 'instagram', code: 'CAROUSEL01', part: [1, 3] }, { file: '01 slide.jpg', folder: 'Instagram/Test', at: 1700000001500 });
ok(D.find(slideOnlyIdx, { id: 'ig-CAROUSEL01', site: 'instagram', code: 'CAROUSEL01' }) === null, 'Saving one slide does not mark the whole carousel as saved');
ok(!!D.find(slideOnlyIdx, { id: 'ig-CAROUSEL01-1', site: 'instagram', code: 'CAROUSEL01', part: [1, 3] }), 'Saved slide matches its own key on retry');
ok(D.find(slideOnlyIdx, { id: 'ig-CAROUSEL01-3', site: 'instagram', code: 'CAROUSEL01', part: [3, 3] }) === null, 'Unsaved slide 3 is not skipped on retry');
const hSlide = D.fromHistory({ id: 'ig-CAROUSEL01-2', site: 'instagram', kind: 'image', link: 'https://www.instagram.com/p/CAROUSEL01/', file: '02 slide.jpg', folder: 'Instagram/Test', at: 1700000001600 });
eq(hSlide && hSlide.keys, ['ig:CAROUSEL01#2'], 'fromHistory keeps slide-level key for old ig-<code>-2 entries');

const igSound = {
  id: 'ig-DhQ29Qit7Zu',
  site: 'instagram',
  soundUrl: 'https://scontent.cdninstagram.com/audio.mp4',
  sound: { id: '29194780000156116' },
};
eq(D.keysFor(igSound), ['igsound:29194780000156116'], 'Instagram Save sound uses igsound:<id> key');
ok(D.find(idx, igSound) === null, 'Instagram Save sound does not collide with the saved reel video');

// ---- 3. X: exact media key across feed & profile; multi-photo tweet does NOT collide ----
const xPhoto1 = {
  id: 'x-HaGlNdbWAAA6Ayd',
  site: 'x',
  link: 'https://x.com/SpaceX/status/2135169835537469642',
  src: 'https://pbs.twimg.com/media/HaGlNdbWAAA6Ayd?format=jpg&name=large',
};
const xPhoto2 = {
  id: 'x-HaGlOK-XEAAHquk',
  site: 'x',
  link: 'https://x.com/SpaceX/status/2135169835537469642',
  src: 'https://pbs.twimg.com/media/HaGlOK-XEAAHquk?format=jpg&name=large',
};
eq(D.keysFor(xPhoto1), ['x:HaGlNdbWAAA6Ayd'], 'X photo key uses media key');
idx = D.record(idx, xPhoto1, {
  file: '01 @SpaceX – Liftoff.jpg',
  folder: 'X Posts/SpaceX',
  at: 1700000002000,
});
ok(
  !!D.find(idx, { site: 'x', src: 'https://pbs.twimg.com/media/HaGlNdbWAAA6Ayd?format=jpg&name=medium' }),
  'X matches same media key across feed and profile sizes'
);
ok(D.find(idx, xPhoto2) === null, 'X does not collide two distinct photos from the same tweet URL');

// ---- 4. YouTube: MP4 and MP3 tracked separately per videoId ----
const ytItem = {
  id: 'yt-dQw4w9WgXcQ',
  site: 'youtube',
  videoId: 'dQw4w9WgXcQ',
  link: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
};
eq(D.keysFor(ytItem, { ytFormat: 'mp4' }), ['yt:dQw4w9WgXcQ:mp4'], 'YouTube MP4 key includes :mp4');
eq(D.keysFor(ytItem, { ytFormat: 'mp3' }), ['yt:dQw4w9WgXcQ:mp3'], 'YouTube MP3 key includes :mp3');

idx = D.record(
  idx,
  ytItem,
  { file: '01 Clip.mp4', folder: 'YouTube/Refs', at: 1700000003000, kind: 'video' },
  { ytFormat: 'mp4' }
);
ok(
  !!D.find(idx, { site: 'youtube', link: 'https://youtu.be/dQw4w9WgXcQ?si=123' }, { ytFormat: 'mp4' }),
  'YouTube MP4 matches youtu.be link for same videoId'
);
ok(
  D.find(idx, { site: 'youtube', videoId: 'dQw4w9WgXcQ' }, { ytFormat: 'mp3' }) === null,
  'YouTube MP4 does not block saving MP3 of the same video'
);
idx = D.record(
  idx,
  ytItem,
  { file: '01 Song.mp3', folder: 'YouTube/Songs', at: 1700000004000, kind: 'mp3' },
  { ytFormat: 'mp3' }
);
ok(
  D.find(idx, { site: 'youtube', link: 'https://www.youtube.com/shorts/dQw4w9WgXcQ' }, { ytFormat: 'mp3' }).file === '01 Song.mp3',
  'YouTube MP3 matches re-saving MP3 and keeps MP4 distinct'
);
ok(
  D.find(idx, ytItem, { ytFormat: 'mp4' }).file === '01 Clip.mp4',
  'YouTube MP4 record remains intact after recording MP3'
);

// ---- 5. Fallback URL normalization ----
const normA = D.keysFor({ link: 'https://www.example.com/gallery/42/?utm_source=ig&igsh=abc&si=xyz#top' });
const normB = D.keysFor({ url: 'https://m.example.com/gallery/42?utm_medium=share&fbclid=999' });
eq(normA, ['url:https://example.com/gallery/42'], 'Fallback URL strips tracking params, www, hash and trailing slash');
eq(normA, normB, 'Fallback URL matches mobile and tracking-param variants');
const normQ1 = D.keysFor({ link: 'https://www.example.com/gallery/42?b=2&utm_source=ig&a=1#top' });
const normQ2 = D.keysFor({ url: 'https://m.example.com/gallery/42?a=1&b=2&si=xyz' });
eq(normQ1, ['url:https://example.com/gallery/42?a=1&b=2'], 'Fallback URL keeps and sorts non-tracking query params');
eq(normQ1, normQ2, 'Fallback URL matches across param order and host prefix');

// ---- 6. countUnique collapses Pinterest pin: + pinh: pair into 1 unique reference ----
// idx currently has: 1 Pinterest (2 keys), 1 Instagram (1 key), 1 X (1 key), 1 YT MP4 (1 key), 1 YT MP3 (1 key) = 5 unique
ok(Object.keys(idx).length === 6 && D.countUnique(idx) === 5, 'countUnique collapses Pinterest pin: and pinh: pair into one reference');
ok(D.countUnique({}) === 0 && D.countUnique(null) === 0, 'countUnique returns 0 for empty or null index');

// ---- 7. merge & prune ----
const merged = D.merge(
  {
    'x:oldKey': { file: 'old.jpg', folder: 'X Posts/A', at: 2000, site: 'x', kind: 'image' },
    'x:keepNew': { file: 'newer-local.jpg', folder: 'X Posts/A', at: 5000, site: 'x', kind: 'image' },
  },
  {
    'x:oldKey': { file: 'updated.jpg', folder: 'X Posts/B', at: 3000, site: 'x', kind: 'image' },
    'x:keepNew': { file: 'older-backup.jpg', folder: 'X Posts/B', at: 1000, site: 'x', kind: 'image' },
    'x:added': { file: 'added.jpg', folder: 'X Posts/C', at: 4000, site: 'x', kind: 'image' },
  }
);
ok(
  merged['x:oldKey'].file === 'updated.jpg' &&
    merged['x:keepNew'].file === 'newer-local.jpg' &&
    merged['x:added'].file === 'added.jpg',
  'merge keeps the newer record per key and unions missing keys'
);
const pruned = D.prune(merged, 2);
ok(
  Object.keys(pruned).length === 2 && !!pruned['x:keepNew'] && !!pruned['x:added'] && !pruned['x:oldKey'],
  'prune keeps only the most recent maxKeys entries'
);
const stripped = D.merge(
  {},
  { 'pin:123456789': { file: '01.jpg', folder: 'Chairs', at: 5000, site: 'pinterest', kind: 'image', downloadId: 7 } },
  { stripIncomingDownloadIds: true }
);
ok(stripped['pin:123456789'] && stripped['pin:123456789'].downloadId == null, 'merge with stripIncomingDownloadIds drops foreign downloadId');
const withMissing = D.record({}, { id: 'x-MissingKey1', site: 'x' }, { file: '01.jpg', folder: 'X Posts', missing: true, at: 6000 });
ok(withMissing['x:MissingKey1'].missing === true, 'record preserves missing: true flag');

// ---- 8. whereLabel ----
ok(
  D.whereLabel({ folder: 'Pinterest Pins/Typography', file: '01 Poster.jpg' }) === 'Typography · 01 Poster.jpg',
  'whereLabel trims default site root and joins folder and file'
);
ok(
  D.whereLabel({ folder: 'YouTube/Songs', file: '' }) === 'Songs',
  'whereLabel works with folder only'
);
ok(D.whereLabel(null) === 'your Pinpick folder', 'whereLabel handles null cleanly');

// ---- 9. Backfill extractors: fromHistory, fromSound, fromDownload ----
const hPin = D.fromHistory({
  id: '123456789',
  site: 'pinterest',
  kind: 'image',
  link: 'https://www.pinterest.com/pin/123456789/',
  thumb: `https://i.pinimg.com/236x/ab/cd/ef/${pinHash}.jpg`,
  file: '01 Poster.jpg',
  folder: 'Pinterest Pins/UI',
  at: 1700000010000,
  downloadId: 9,
});
ok(
  hPin && hPin.keys.includes('pin:123456789') && hPin.keys.includes(`pinh:${pinHash}`) && hPin.record.downloadId === 9,
  'fromHistory extracts Pinterest id + hash keys and metadata'
);

const hYt = D.fromHistory({
  id: 'yt-abc12345678',
  site: 'youtube',
  kind: 'mp3',
  link: 'https://www.youtube.com/watch?v=abc12345678',
  file: '01 Track.mp3',
  folder: 'YouTube/Songs',
  at: 1700000020000,
});
eq(hYt && hYt.keys, ['yt:abc12345678:mp3'], 'fromHistory extracts YouTube MP3 key');

const sEntries = D.fromSound({
  id: 'sound-1',
  savedAt: 1700000030000,
  from: [{ link: 'https://www.instagram.com/reel/C9abcDE1234/', file: '01 reel.mp4', folder: 'Motion', at: 1700000030000 }],
  savedMp3: { videoId: 'xyz98765432', file: '01 Full Song.mp3', folder: 'YouTube/Songs', at: 1700000031000, downloadId: 55 },
});
ok(
  sEntries.length === 2 &&
    sEntries[0].keys[0] === 'ig:C9abcDE1234' &&
    sEntries[1].keys[0] === 'yt:xyz98765432:mp3' &&
    sEntries[1].record.downloadId === 55,
  'fromSound extracts Instagram reel and saved YouTube MP3 entries'
);

const dlPin = D.fromDownload({
  id: 77,
  state: 'complete',
  finalUrl: `https://i.pinimg.com/originals/ab/cd/ef/${pinHash}.jpg`,
  filename: '/Users/demo/Downloads/Pinterest Pins/Moodboard/01 Card.jpg',
  endTime: '2026-12-25T10:00:00.000Z',
});
ok(
  dlPin &&
    dlPin.keys[0] === `pinh:${pinHash}` &&
    dlPin.record.site === 'pinterest' &&
    dlPin.record.file === '01 Card.jpg' &&
    dlPin.record.folder === 'Pinterest Pins/Moodboard' &&
    dlPin.record.downloadId === 77,
  'fromDownload extracts pinh: key and folder/file from completed Pinterest download'
);

const dlX = D.fromDownload({
  id: 88,
  state: 'complete',
  url: 'https://pbs.twimg.com/media/HaGlNdbWAAA6Ayd.jpg',
  filename: '/Users/demo/Downloads/X Posts/SpaceX/01 @SpaceX.jpg',
  endTime: '2026-12-25T10:05:00.000Z',
});
ok(
  dlX && dlX.keys[0] === 'x:HaGlNdbWAAA6Ayd' && dlX.record.site === 'x' && dlX.record.downloadId === 88,
  'fromDownload extracts x: key from completed X download'
);

ok(
  D.fromDownload({ id: 89, state: 'in_progress', url: 'https://pbs.twimg.com/media/HaGlNdbWAAA6Ayd.jpg', filename: '/tmp/a.jpg' }) === null,
  'fromDownload ignores incomplete downloads'
);
ok(
  D.fromDownload({ id: 90, state: 'complete', url: 'https://example.com/file.zip', filename: '/tmp/file.zip' }) === null,
  'fromDownload ignores unrelated URLs'
);

process.exit(bad ? 1 : 0);
