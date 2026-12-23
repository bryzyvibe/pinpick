// The Sounds page: every sound used by the Instagram posts Pinpick has saved.
const $ = (id) => document.getElementById(id);
let sounds = [];
let onlyHot = false;

const el = (tag, cls, text) => Object.assign(document.createElement(tag), cls ? { className: cls } : {}, text != null ? { textContent: text } : {});
const APPLE = { origins: ['https://itunes.apple.com/*'] };
let finder = false; // Song Finder is on
const clock = (ms) => `${Math.floor(Math.round(ms / 1000) / 60)}:${String(Math.round(ms / 1000) % 60).padStart(2, '0')}`;
// The song in a sound: Instagram's own label, or the name you gave it. Null for a voice or an unnamed sound.
const songIn = (s) => s.named || (s.kind === 'song' && s.title ? { title: s.title, artist: s.artist } : null);

// Change one sound in the list, whatever else has changed meanwhile.
async function change(id, patch) {
  const { pinpickSounds = [] } = await chrome.storage.local.get('pinpickSounds');
  await chrome.storage.local.set({ pinpickSounds: pinpickSounds.map((s) => (s.id === id ? { ...s, ...patch } : s)) });
}

// One sound plays at a time: a reel for Shazam to listen to, or a preview of a song.
const player = new Audio();
let playing = ''; // the id of the row being heard
let naming = null; // { id, text, say, picks }: the row being named
function hush() {
  player.pause();
  playing = '';
}
player.addEventListener('ended', () => (hush(), paint()));
async function play(id, url, loop) {
  player.src = url;
  player.loop = loop;
  await player.play();
  playing = id;
}

const day = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

function shown() {
  const q = $('find').value.trim().toLowerCase();
  return sounds.filter((s) => (!onlyHot || s.trending) && (!q || [s.title, s.artist, s.named && `${s.named.title} ${s.named.artist}`, ...s.from.map((f) => `${f.file} ${f.handle}`)].join(' ').toLowerCase().includes(q)));
}

async function copy(button, text) {
  const was = button.textContent;
  let said = 'Copied';
  try {
    await navigator.clipboard.writeText(text);
  } catch (_) {
    said = "Couldn't copy";
  }
  button.textContent = said;
  setTimeout(() => (button.textContent = was), 1400);
}

// "Full song: 1:51 · Preview · iTunes $0.69 · Spotify · Apple Music · YouTube Music"
function fullSong(s, song) {
  const line = el('div', 'from full', 'Full song: ');
  const add = (node) => line.append(line.childNodes.length > 1 ? ' · ' : '', node);
  const link = (name, href, title) => add(Object.assign(el('a', '', name), { href, target: '_blank', rel: 'noreferrer', title }));
  const m = s.match && !s.match.none ? s.match : null;
  if (m) {
    if (m.ms) add(clock(m.ms));
    if (m.preview) {
      const id = `${s.id}-preview`;
      const b = el('button', 'text', playing === id ? 'Stop' : 'Preview');
      b.onclick = async () => {
        const was = playing === id;
        hush();
        if (!was) await play(id, m.preview, false).catch(() => {});
        paint();
      };
      add(b);
    }
    if (m.price) link(`iTunes ${new Intl.NumberFormat(undefined, { style: 'currency', currency: m.currency || 'USD' }).format(m.price)}`, `${m.url}${m.url.includes('?') ? '&' : '?'}app=itunes`, 'Buy the full song in the iTunes Store');
  }
  const q = encodeURIComponent([song.title, song.artist].filter(Boolean).join(' '));
  link('Spotify', `https://open.spotify.com/search/${q}`, 'Look for it on Spotify');
  link('Apple Music', m ? m.url : `https://music.apple.com/us/search?term=${q}`, m ? 'Open it on Apple Music' : 'Look for it on Apple Music');
  link('YouTube Music', `https://music.youtube.com/search?q=${q}`, 'Look for it on YouTube Music');
  return line;
}

// ---- Naming an original sound, with Shazam's help ----
// Shazam's extension listens to the tab you're on. So play the reel here, and note what it says.
function stopNaming() {
  naming = null;
  hush();
  paint();
}
async function startNaming(s) {
  hush();
  const mine = (naming = { id: s.id, text: '', say: 'Loading the reel…', picks: [] });
  paint();
  let url = null;
  for (const { link } of s.from.filter((f) => /\/p\//.test(f.link)).slice(0, 3)) {
    url = ((await chrome.runtime.sendMessage({ type: 'pinpick:hear', link }).catch(() => null)) || {}).url;
    if (url || naming !== mine) break;
  }
  if (naming !== mine) return;
  try {
    if (!url) throw new Error('no video');
    await play(s.id, url, true);
    mine.say = 'Playing on repeat. Click Shazam in your toolbar, then type the song it finds.';
  } catch (_) {
    mine.say = "The reel couldn't be played here. Open it on Instagram, click Shazam there, then type the song it finds.";
  }
  if (naming === mine) paint();
  else hush();
}
async function setName(s, song) {
  if (!song.title) return;
  naming = null;
  hush();
  await change(s.id, { named: { title: song.title, artist: song.artist }, match: song.url ? song : null });
}
let typing = null;
function namePanel(s) {
  const box = el('form', 'naming');
  const input = Object.assign(el('input'), { value: naming.text, placeholder: 'Song – Artist', autocomplete: 'off', spellcheck: false });
  input.setAttribute('aria-label', 'Which song is it?');
  input.oninput = () => {
    const mine = naming;
    mine.text = input.value;
    clearTimeout(typing);
    if (finder && input.value.trim().length > 2)
      typing = setTimeout(async () => {
        const found = await PinpickSongs.search(input.value.trim().replace(/\s+[–—-]\s+|\s+by\s+/i, ' '), 4).catch(() => []);
        if (naming !== mine) return;
        const seen = new Set(); // the same song comes back once per album
        mine.picks = found.filter((r) => r.trackName && r.trackViewUrl).map(PinpickSongs.tidy).filter((p) => !seen.has(`${p.title}|${p.artist}`) && seen.add(`${p.title}|${p.artist}`));
        paint();
      }, 500);
  };
  box.onsubmit = (e) => {
    e.preventDefault();
    setName(s, PinpickSongs.parse(input.value));
  };
  const picks = el('div', 'picks');
  for (const p of naming.picks) {
    const b = Object.assign(el('button', '', `${p.title} – ${p.artist}`), { type: 'button' });
    b.onclick = () => setName(s, p);
    picks.append(b);
  }
  const line = el('div', 'line');
  line.append(input, Object.assign(el('button', 'btn primary', 'Save'), { type: 'submit' }));
  const say = el('div', 'say', naming.say);
  say.setAttribute('aria-live', 'polite');
  box.append(say, line, ...(naming.picks.length ? [picks] : []));
  return box;
}

// ---- Song Finder: look up every named song once ----
let finding = false;
async function findSongs() {
  if (finding || !finder) return;
  finding = true;
  try {
    const tried = new Set();
    for (;;) {
      const next = sounds.find((s) => songIn(s) && !s.match && !tried.has(s.id));
      if (!next || !finder) break;
      tried.add(next.id);
      const match = await PinpickSongs.find(songIn(next));
      await change(next.id, { match: match || { none: true, at: Date.now() } });
      await load();
    }
  } catch (_) {
    // offline, or Apple is busy: tried again the next time this page opens
  } finally {
    finding = false;
  }
}
async function paintFinder() {
  finder = await chrome.permissions.contains(APPLE).catch(() => false);
  $('finder').setAttribute('aria-pressed', String(finder));
  $('finderNote').textContent = finder
    ? "Song Finder is on: Pinpick looks up each song's title and artist in Apple's catalog."
    : "Turn on Song Finder to get each song's length, a preview and a link to buy it. Pinpick sends song titles and artists to Apple's song search.";
}

function row(s) {
  const li = el('li');
  const what = el('div', 'what');
  const title = el('div', 'title');
  const song = songIn(s);
  title.append(el('span', '', song ? song.title : s.title || 'Original audio'));
  if (s.trending) Object.assign(title.appendChild(el('span', 'hot', 'Trending')), { title: `Instagram marked it as trending when you saved it, ${day(s.savedAt)}` });
  what.append(title, el('div', 'by', (s.named ? [s.named.artist, `in @${s.artist}'s original audio`] : [s.kind === 'original' && s.artist ? `@${s.artist}` : s.artist, s.kind === 'original' ? 'original audio' : '']).filter(Boolean).join(' · ')));
  const [last] = s.from;
  if (last) {
    const whole = last.link === s.url; // saved from the sound's own page
    const from = el('div', 'from', whole ? 'Saved in full as ' : 'Used in ');
    from.append(Object.assign(el('a', '', last.file), { href: last.link, target: '_blank', rel: 'noreferrer', title: whole ? 'Open the sound on Instagram' : 'Open the post on Instagram' }));
    from.append(s.from.length > 1 ? ` and ${s.from.length - 1} more` : '', ` · ${day(s.savedAt)}`);
    what.append(from);
  }
  const acts = el('div', 'acts');
  const copyBtn = el('button', '', 'Copy link');
  copyBtn.onclick = () => copy(copyBtn, s.url);
  const remove = Object.assign(el('button', 'remove', '✕'), { title: 'Remove from this list' });
  remove.setAttribute('aria-label', `Remove ${s.title}`);
  remove.onclick = async () => {
    const { pinpickSounds = [] } = await chrome.storage.local.get('pinpickSounds');
    await chrome.storage.local.set({ pinpickSounds: pinpickSounds.filter((x) => x.id !== s.id) });
  };
  if (s.kind === 'original' && s.from.some((f) => /\/p\//.test(f.link))) {
    const name = Object.assign(el('button', '', s.named ? 'Rename' : 'Name it'), { title: 'Play it for Shazam, and note which song it is' });
    name.setAttribute('aria-expanded', String(!!naming && naming.id === s.id));
    name.onclick = () => (naming && naming.id === s.id ? stopNaming() : startNaming(s));
    acts.append(name);
  }
  acts.append(copyBtn, Object.assign(el('a', 'btn primary', 'Open'), { href: s.url, target: '_blank', rel: 'noreferrer' }), remove);
  li.append(what, acts);
  if (song) li.append(fullSong(s, song));
  if (naming && naming.id === s.id) li.append(namePanel(s));
  return li;
}

function paint() {
  const now = shown();
  $('tools').hidden = $('finderNote').hidden = !sounds.length;
  $('list').hidden = !now.length;
  const typingNow = document.activeElement && document.activeElement.closest('.naming') && document.activeElement.selectionStart;
  $('list').replaceChildren(...now.map(row));
  const field = $('list').querySelector('.naming input');
  if (field && (typingNow != null || (naming && !naming.text))) {
    field.focus();
    if (typingNow != null) field.setSelectionRange(typingNow, typingNow);
  }
  $('empty').hidden = !!now.length;
  $('empty').textContent = sounds.length ? 'No sounds match.' : 'Nothing here yet. Save a reel from Instagram, and the sound it uses shows up here with a link.';
}

async function load() {
  sounds = (await chrome.storage.local.get('pinpickSounds')).pinpickSounds || [];
  paint();
  findSongs();
}
$('finder').addEventListener('click', async () => {
  await (finder ? chrome.permissions.remove(APPLE) : chrome.permissions.request(APPLE)).catch(() => {});
  await paintFinder();
  load();
});
$('find').addEventListener('input', paint);
$('hot').addEventListener('click', () => {
  onlyHot = !onlyHot;
  $('hot').setAttribute('aria-pressed', String(onlyHot));
  paint();
});
$('copyAll').addEventListener('click', () => copy($('copyAll'), shown().map((s) => `${[(songIn(s) || s).title, (songIn(s) || s).artist].filter(Boolean).join(' – ')}\n${s.url}`).join('\n\n')));
$('csv').addEventListener('click', () => {
  // A leading = + - or @ would run as a formula in a spreadsheet.
  const cell = (v) => `"${String(v ?? '').replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
  const lines = [['Sound', 'Artist', 'Full length', 'Trending', 'Audio link', 'File', 'Post', 'Saved'], ...shown().flatMap((s) => s.from.map((f) => [(songIn(s) || s).title, (songIn(s) || s).artist, s.match && s.match.ms ? clock(s.match.ms) : '', s.trending ? 'yes' : '', s.url, f.file, f.link, new Date(f.at).toISOString().slice(0, 10)]))];
  const a = Object.assign(document.createElement('a'), { download: 'Instagram sounds.csv', href: URL.createObjectURL(new Blob(['\ufeff' + lines.map((l) => l.map(cell).join(',')).join('\r\n')], { type: 'text/csv' })) });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});
chrome.storage.onChanged.addListener((c, area) => area === 'local' && c.pinpickSounds && load());
paintFinder().then(load);
