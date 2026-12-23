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

// ---- The player: one sound at a time, with its controls at the bottom of the page ----
const player = new Audio();
player.volume = Number(localStorage.volume ?? 1);
let heard = null; // { id, title, note }: what the player holds. The id is the sound's, plus "-preview" for a song.
let waiting = ''; // the id of a reel being fetched
let naming = null; // { id, text, failed, picks, fresh }: the row being named
const reelOf = new Map(); // sound id -> the address of a reel that uses it
const reelsOf = (s) => s.from.map((f) => f.link).filter((link) => /\/p\//.test(link));

function stop() {
  waiting = '';
  heard = null;
  player.pause();
  player.removeAttribute('src');
  paintPlayer();
}
async function start(next, url, loop) {
  heard = next;
  player.src = url;
  player.loop = loop;
  paintPlayer();
  // Pausing before it has started isn't a failure: it's held, ready to play.
  await player.play().catch((err) => {
    if (err.name !== 'AbortError') throw err;
  });
}
const resume = () => (heard ? player.play().catch(() => {}) : Promise.resolve());
// Play a reel that uses this sound. True once it plays.
async function playReel(s) {
  if (heard && heard.id === s.id) {
    await resume();
    return true;
  }
  stop();
  waiting = s.id;
  paintPlayer();
  let url = reelOf.get(s.id) || null;
  for (const link of url ? [] : reelsOf(s).slice(0, 3)) {
    url = ((await chrome.runtime.sendMessage({ type: 'pinpick:hear', link }).catch(() => null)) || {}).url;
    if (url || waiting !== s.id) break;
  }
  if (waiting !== s.id) return null; // stopped, or another one was started
  waiting = '';
  const song = songIn(s);
  try {
    if (!url) throw new Error('no video');
    reelOf.set(s.id, url);
    await start({ id: s.id, title: song ? song.title : s.title || 'Original audio', note: `${s.from[0].handle ? `@${s.from[0].handle}'s reel` : 'The reel'}, on repeat` }, url, true);
    return true;
  } catch (_) {
    if (!heard || heard.id !== s.id) return null;
    reelOf.delete(s.id);
    stop();
    return false;
  }
}
const PLAY = 'M8 5.5v13l11-6.5z';
const PAUSE = 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z';
const icon = (d) => `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`;
// Only touches the controls, so a name being typed is left alone.
function paintPlayer() {
  const on = (id) => !!heard && heard.id === id && !player.paused;
  document.querySelectorAll('[data-play]').forEach((b) => {
    const id = b.dataset.play;
    const now = on(id);
    if (b.classList.contains('round')) {
      b.innerHTML = icon(now ? PAUSE : PLAY);
      b.classList.toggle('on', now);
      b.classList.toggle('wait', waiting === id);
      b.title = now ? 'Pause' : 'Play the reel';
      b.setAttribute('aria-label', b.title);
    } else b.textContent = b.dataset.words.split('|')[now ? 1 : 0];
  });
  const say = document.querySelector('.say');
  if (say && naming) {
    say.textContent = naming.failed
      ? "The reel couldn't be played here. Open it on Instagram, click Shazam there, then type the song it finds."
      : waiting === naming.id
        ? 'Loading the reel…'
        : on(naming.id)
          ? 'Playing on repeat. Click Shazam in your toolbar, then type the song it finds.'
          : 'Paused. Play it, click Shazam in your toolbar, then type the song it finds.';
  }
  $('player').hidden = !heard;
  document.body.classList.toggle('playing', !!heard);
  if (!heard) return;
  $('pTitle').textContent = heard.title;
  $('pNote').textContent = heard.note;
  $('pToggle').innerHTML = icon(player.paused ? PLAY : PAUSE);
  $('pToggle').title = player.paused ? 'Play' : 'Pause';
  $('pToggle').setAttribute('aria-label', $('pToggle').title);
  paintTime();
}
function paintTime() {
  const long = Number.isFinite(player.duration) ? player.duration : 0;
  $('pTime').textContent = `${clock(player.currentTime * 1000)} / ${clock(long * 1000)}`;
  $('pSeek').max = long || 1;
  $('pSeek').value = player.currentTime;
}
player.addEventListener('play', () => heard || player.pause()); // never a sound without its controls
['play', 'pause'].forEach((type) => player.addEventListener(type, paintPlayer));
['timeupdate', 'loadedmetadata'].forEach((type) => player.addEventListener(type, () => heard && paintTime()));
player.addEventListener('ended', stop);
$('pToggle').addEventListener('click', () => (player.paused ? resume() : player.pause()));
$('pStop').addEventListener('click', stop);
$('pSeek').addEventListener('input', () => (player.currentTime = Number($('pSeek').value)));
$('pVolume').value = player.volume;
$('pVolume').addEventListener('input', () => (localStorage.volume = player.volume = Number($('pVolume').value)));
// Going to another tab pauses it. Shazam's own window opens over this one, so it can still listen.
document.addEventListener('visibilitychange', () => document.hidden && player.pause());
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (naming) stopNaming();
  else stop();
});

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

// A YouTube search for the song, ready to open. The song's own page isn't known, so you pick the right result.
const youtube = (song) => `https://www.youtube.com/results?search_query=${encodeURIComponent([song.title, song.artist].filter(Boolean).join(' ').replace(/[´`‘’]/g, "'"))}`;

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
      const b = el('button', 'text');
      Object.assign(b.dataset, { play: id, words: 'Preview|Stop' });
      b.onclick = () => {
        const was = heard && heard.id === id;
        stop();
        if (!was) start({ id, title: m.title, note: `${m.artist} · preview from Apple` }, m.preview, false).catch(() => {});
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
  const { id } = naming || {};
  naming = null;
  if (waiting === id || (heard && heard.id === id)) stop();
  paint();
}
async function startNaming(s) {
  const mine = (naming = { id: s.id, text: '', failed: false, picks: [], fresh: true });
  paint();
  const plays = await playReel(s);
  if (naming !== mine) return;
  mine.failed = plays === false;
  paintPlayer();
}
// Done naming: keep the song, or remember that Shazam didn't find one. Either way the row closes.
async function setName(s, song) {
  const found = song && song.title;
  stopNaming();
  await change(s.id, found ? { named: { title: song.title, artist: song.artist }, noSong: false, match: song.url ? song : null } : { named: null, noSong: !s.named, match: null });
}
let typing = null;
function namePanel(s) {
  const box = el('form', 'naming');
  const input = Object.assign(el('input'), { value: naming.text, placeholder: 'Song – Artist', autocomplete: 'off', spellcheck: false });
  input.setAttribute('aria-label', 'Which song is it?');
  const saveWords = () => (input.value.trim() ? 'Save' : s.named ? 'Remove name' : 'No song found');
  input.oninput = () => {
    const mine = naming;
    mine.text = input.value;
    save.textContent = saveWords();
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
  const save = Object.assign(el('button', 'btn primary', saveWords()), { type: 'submit' });
  const hear = Object.assign(el('button'), { type: 'button' });
  Object.assign(hear.dataset, { play: s.id, words: 'Play|Pause' });
  hear.onclick = () => togglePlay(s);
  const cancel = Object.assign(el('button', '', 'Cancel'), { type: 'button', title: 'Close without changing anything (Esc)' });
  cancel.onclick = stopNaming;
  const picks = el('div', 'picks');
  for (const p of naming.picks) {
    const b = Object.assign(el('button', '', `${p.title} – ${p.artist}`), { type: 'button' });
    b.onclick = () => setName(s, p);
    picks.append(b);
  }
  const line = el('div', 'line');
  line.append(input, save, hear, cancel);
  const say = el('div', 'say');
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

function togglePlay(s) {
  if (heard && heard.id === s.id && !player.paused) player.pause();
  else if (waiting === s.id) stop();
  else
    playReel(s).then((plays) => {
      if (plays !== false) return;
      if (naming && naming.id === s.id) naming.failed = true;
      flash("That reel couldn't be played here. Open the post on Instagram instead.");
      paintPlayer();
    });
}
let flashing = null;
function flash(text) {
  $('flash').textContent = text;
  $('flash').hidden = false;
  clearTimeout(flashing);
  flashing = setTimeout(() => ($('flash').hidden = true), 5000);
}

function row(s) {
  const li = el('li');
  const what = el('div', 'what');
  const title = el('div', 'title');
  const song = songIn(s);
  title.append(el('span', '', song ? song.title : s.title || 'Original audio'));
  if (s.trending) Object.assign(title.appendChild(el('span', 'hot', 'Trending')), { title: `Instagram marked it as trending when you saved it, ${day(s.savedAt)}` });
  what.append(title, el('div', 'by', (s.named ? [s.named.artist, `in @${s.artist}'s original audio`] : [s.kind === 'original' && s.artist ? `@${s.artist}` : s.artist, s.kind === 'original' ? 'original audio' : '', s.noSong ? 'no song found' : '']).filter(Boolean).join(' · ')));
  const [last] = s.from;
  if (last) {
    const whole = last.link === s.url; // saved from the sound's own page
    const from = el('div', 'from used');
    from.append(el('span', '', whole ? 'Saved in full as ' : 'Used in '));
    from.append(Object.assign(el('a', '', last.file), { href: last.link, target: '_blank', rel: 'noreferrer', title: whole ? 'Open the sound on Instagram' : 'Open the post on Instagram' }));
    from.append(el('span', '', `${s.from.length > 1 ? ` and ${s.from.length - 1} more` : ''} · ${day(s.savedAt)}`));
    what.append(from);
  }
  const acts = el('div', 'acts');
  const copyBtn = el('button', '', 'Copy link');
  copyBtn.onclick = () => copy(copyBtn, s.url);
  const remove = Object.assign(el('button', 'remove', '✕'), { title: 'Remove from this list' });
  remove.setAttribute('aria-label', `Remove ${s.title}`);
  remove.onclick = async () => {
    if (heard && heard.id.startsWith(s.id)) stop();
    if (naming && naming.id === s.id) naming = null;
    const { pinpickSounds = [] } = await chrome.storage.local.get('pinpickSounds');
    await chrome.storage.local.set({ pinpickSounds: pinpickSounds.filter((x) => x.id !== s.id) });
  };
  if (s.kind === 'original' && s.from.some((f) => /\/p\//.test(f.link))) {
    const name = Object.assign(el('button', '', s.named ? 'Rename' : s.noSong ? 'Try again' : 'Name it'), { title: 'Play it for Shazam, and note which song it is' });
    name.setAttribute('aria-expanded', String(!!naming && naming.id === s.id));
    name.onclick = () => (naming && naming.id === s.id ? stopNaming() : startNaming(s));
    acts.append(name);
  }
  if (song) acts.append(Object.assign(el('a', 'btn', 'YouTube'), { href: youtube(song), target: '_blank', rel: 'noreferrer', title: `Search YouTube for “${[song.title, song.artist].filter(Boolean).join(' ')}”` }));
  acts.append(copyBtn, Object.assign(el('a', 'btn primary', 'Open'), { href: s.url, target: '_blank', rel: 'noreferrer' }), remove);
  if (reelsOf(s).length) {
    const b = el('button', 'round');
    b.dataset.play = s.id;
    b.onclick = () => togglePlay(s);
    li.append(b);
  }
  li.append(what, acts);
  if (song) li.append(fullSong(s, song));
  li.classList.toggle('plays', !!reelsOf(s).length);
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
  if (field && (typingNow != null || naming.fresh)) {
    naming.fresh = false;
    field.focus();
    if (typingNow != null) field.setSelectionRange(typingNow, typingNow);
  }
  paintPlayer();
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
  const lines = [['Sound', 'Artist', 'Full length', 'Trending', 'YouTube search', 'Audio link', 'File', 'Post', 'Saved'], ...shown().flatMap((s) => s.from.map((f) => [(songIn(s) || s).title, (songIn(s) || s).artist, s.match && s.match.ms ? clock(s.match.ms) : '', s.trending ? 'yes' : '', songIn(s) ? youtube(songIn(s)) : '', s.url, f.file, f.link, new Date(f.at).toISOString().slice(0, 10)]))];
  const a = Object.assign(document.createElement('a'), { download: 'Instagram sounds.csv', href: URL.createObjectURL(new Blob(['\ufeff' + lines.map((l) => l.map(cell).join(',')).join('\r\n')], { type: 'text/csv' })) });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});
chrome.storage.onChanged.addListener((c, area) => area === 'local' && c.pinpickSounds && load());
paintFinder().then(load);
