// The Sounds page: every sound used by the Instagram reels and YouTube songs Pinpick has saved.
const $ = (id) => document.getElementById(id);
let sounds = [];
let onlyHot = false;
let onlyNeedsMp3 = false;
let srcFilter = 'all'; // 'all' | 'instagram' | 'youtube'
let vibeFilter = ''; // lowercase vibe tag, or '' for all vibes
let sortMode = localStorage.pinpickSoundSort || 'newest'; // newest | oldest | folder | source | title

const el = (tag, cls, text) => Object.assign(document.createElement(tag), cls ? { className: cls } : {}, text != null ? { textContent: text } : {});
const APPLE = { origins: ['https://itunes.apple.com/*'] };
const YOUTUBE = { origins: ['https://*.youtube.com/*', 'https://*.googlevideo.com/*', 'https://i.ytimg.com/*'] };
const VIBE_PRESETS = ['Cinematic', 'Electronic', 'Minimal', 'Upbeat', 'Ambient', 'Voiceover', 'Hype', 'Lo-fi'];
const THUMB_FALLBACK = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 72 42"><rect width="72" height="42" fill="none"/><path d="M32 14v14l11-7z" fill="#8e8e93" opacity=".6"/></svg>');
let finder = false; // Song Finder is on
let ytOn = false; // YouTube permission is on
let collection = ''; // active collection name, if layout === 'collection'
let pasteOpen = false;
let pasteBusy = false;
let pasteDest = 'songs'; // 'songs' | 'last' | 'custom'
const clock = (ms) => `${Math.floor(Math.round(ms / 1000) / 60)}:${String(Math.round(ms / 1000) % 60).padStart(2, '0')}`;
// The song in a sound: Instagram's own label, or the name you gave it. Null for a voice or an unnamed sound.
const songIn = (s) => s.named || (s.kind === 'song' && s.title ? { title: s.title, artist: s.artist } : null);
const vibeTagsOf = (s) => String(s.vibe || '').split(',').map((t) => t.trim()).filter(Boolean);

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
let vibing = null; // { id, text, fresh }: the row whose vibe/use-case note is being edited
let ytPicker = null; // { id, query, status, results, error, savingId, where }: inline YouTube MP3 drawer
let batch = null; // { stop, done, total, saved }: batch "Get missing MP3s" state
const reelOf = new Map(); // sound id -> the address of a reel that uses it
const reelsOf = (s) => (s.from || []).map((f) => f.link).filter((link) => /\/p\//.test(link));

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
  const firstFrom = s.from && s.from[0];
  try {
    if (!url) throw new Error('no video');
    reelOf.set(s.id, url);
    await start({ id: s.id, title: song ? song.title : s.title || 'Original audio', note: `${firstFrom && firstFrom.handle ? `@${firstFrom.handle}'s reel` : 'The reel'}, on repeat` }, url, true);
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
      const idleLabel = id.startsWith('yt-') ? 'Play preview' : 'Play the reel';
      b.title = now ? 'Pause' : idleLabel;
      b.setAttribute('aria-label', b.title);
    } else b.textContent = b.dataset.words.split('|')[now ? 1 : 0];
  });
  document.querySelectorAll('#list > li[data-sound-id]').forEach((li) => {
    const id = li.dataset.soundId;
    const active =
      !!heard &&
      !player.paused &&
      (heard.id === id ||
        heard.id === `${id}-preview` ||
        (!!ytPicker && ytPicker.id === id && heard.id.startsWith('yt-')));
    li.classList.toggle('is-playing', active);
  });
  const say = document.querySelector('.say');
  if (say && naming) {
    say.textContent = naming.failed
      ? "The reel couldn't be played here. Open it on Instagram, click Shazam there, then type the song it finds."
      : waiting === naming.id
        ? 'Loading the reel…'
        : on(naming.id)
          ? 'Playing on repeat. Use macOS Shazam in your menu bar (or Open reel for the Shazam extension), then type the song or vibe below.'
          : 'Paused. Play it and use macOS Shazam in your menu bar (or Open reel), then type the song or vibe below.';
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
  if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
    const t = document.activeElement;
    const typingField = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    if (!typingField && !$('subtools').hidden && !$('searchWrap').hidden) {
      e.preventDefault();
      $('find').focus();
      $('find').select();
    }
    return;
  }
  if (e.key !== 'Escape') return;
  if (naming) stopNaming();
  else if (vibing) closeVibe();
  else if (ytPicker) closeYtPicker();
  else if (pasteOpen) closePasteDrawer();
  else stop();
});

const day = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
function shortFolder(folder) {
  const parts = String(folder || '')
    .replace(/\\/g, '/')
    .split('/')
    .map((p) => p.trim())
    .filter(Boolean);
  if (!parts.length) return '';
  if (parts.length >= 2 && /^(?:downloads|pinterest pins|x posts|instagram|youtube)$/i.test(parts[0])) {
    return parts.slice(1).join(' / ');
  }
  return parts.slice(-2).join(' / ');
}
function whereLabel(file, folder) {
  const f = shortFolder(folder);
  const n = String(file || '').trim();
  if (f && n) return `${f} · ${n}`;
  return f || n || 'your Pinpick folder';
}
const sourceOf = (s) => (s.source === 'youtube' ? 'youtube' : 'instagram');
const sourceLabel = (s) => (sourceOf(s) === 'youtube' ? 'YouTube' : 'Instagram');
const folderOf = (s) => (s.savedMp3 && s.savedMp3.folder) || (s.from && s.from[0] && s.from[0].folder) || 'Unsorted';
const displayTitle = (s) => ((songIn(s) || s).title || 'Original audio').toLowerCase();
const isFiltered = () => !!($('find').value.trim() || onlyHot || onlyNeedsMp3 || srcFilter !== 'all' || vibeFilter);

function shown() {
  const q = $('find').value.trim().toLowerCase();
  const list = sounds.filter((s) => {
    if (onlyHot && !s.trending) return false;
    if (srcFilter !== 'all' && sourceOf(s) !== srcFilter) return false;
    if (onlyNeedsMp3 && (!songIn(s) || (s.savedMp3 && s.savedMp3.file))) return false;
    if (vibeFilter && !vibeTagsOf(s).some((t) => t.toLowerCase() === vibeFilter)) return false;
    if (!q) return true;
    const hay = [
      s.title,
      s.artist,
      s.vibe,
      sourceLabel(s),
      folderOf(s),
      s.named && `${s.named.title} ${s.named.artist}`,
      ...(s.from || []).map((f) => `${f.file} ${f.handle} ${f.folder || ''}`),
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });
  if (sortMode === 'oldest') return list.slice().sort((a, b) => (a.savedAt || 0) - (b.savedAt || 0));
  if (sortMode === 'title') return list.slice().sort((a, b) => displayTitle(a).localeCompare(displayTitle(b)));
  return list.slice().sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
}

async function copy(button, text) {
  const target = button.querySelector('.tool-label') || button;
  const was = target.textContent;
  button.dataset.copying = '1';
  let said = 'Copied';
  try {
    await navigator.clipboard.writeText(text);
  } catch (_) {
    said = "Couldn't copy";
  }
  target.textContent = said;
  setTimeout(() => {
    delete button.dataset.copying;
    target.textContent = button.id === 'copyAll' ? copyAllLabel(shown().length) : was;
  }, 1400);
}
const copyAllLabel = (count) => (isFiltered() ? `Copy ${count} link${count === 1 ? '' : 's'}` : 'Copy all links');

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
  if (s.savedMp3 && s.savedMp3.file) {
    add(el('span', 'saved-mp3', 'MP3 saved ✓'));
    if (s.savedMp3.downloadId != null) {
      const show = el('button', 'text', 'Show in Finder');
      show.onclick = async () => {
        const r = await chrome.runtime
          .sendMessage({
            type: 'pinpick:reveal',
            downloadId: s.savedMp3.downloadId,
            from: 'sound',
            how: 'click',
            expect: { file: s.savedMp3.file || '', folder: s.savedMp3.folder || '' },
          })
          .catch(() => null);
        if (r && r.via === 'not found') {
          flash(`Saved in ${whereLabel(s.savedMp3.file, s.savedMp3.folder)}`);
        }
      };
      add(show);
    }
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
  const input = Object.assign(el('input'), { value: naming.text, placeholder: 'Song – Artist, or a vibe (e.g. electronic digital vibe)', autocomplete: 'off', spellcheck: false });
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
  const reelUrl = reelsOf(s)[0];
  const openReel = reelUrl ? Object.assign(el('a', 'btn', 'Open reel'), { href: reelUrl, target: '_blank', rel: 'noreferrer', title: 'Open this reel on Instagram (for the Shazam browser extension)' }) : null;
  const cancel = Object.assign(el('button', '', 'Cancel'), { type: 'button', title: 'Close without changing anything (Esc)' });
  cancel.onclick = stopNaming;
  const picks = el('div', 'picks');
  for (const p of naming.picks) {
    const b = Object.assign(el('button', '', `${p.title} – ${p.artist}`), { type: 'button' });
    b.onclick = () => setName(s, p);
    picks.append(b);
  }
  const line = el('div', 'line');
  line.append(input, save, hear, ...(openReel ? [openReel] : []), cancel);
  const say = el('div', 'say');
  say.setAttribute('aria-live', 'polite');
  box.append(say, line, ...(naming.picks.length ? [picks] : []));
  return box;
}

// ---- Vibe / mood note on any sound (e.g. "electronic digital vibe", "cinematic intro") ----
function closeVibe() {
  vibing = null;
  paint();
}
function openVibe(s) {
  naming = null;
  ytPicker = null;
  vibing = { id: s.id, text: s.vibe || '', fresh: true };
  paint();
}
async function saveVibe(s, text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  vibing = null;
  await change(s.id, { vibe: clean || null });
}
function vibePanel(s) {
  const form = el('form', 'vibebox');
  const line = el('div', 'line');
  const input = Object.assign(el('input'), {
    value: vibing.text,
    placeholder: 'Vibe or use case (e.g. electronic digital vibe, launch reel)',
    autocomplete: 'off',
    spellcheck: false,
  });
  input.setAttribute('aria-label', 'Vibe or mood note');
  const saveWords = () => (input.value.trim() ? 'Save vibe' : s.vibe ? 'Clear vibe' : 'Done');
  const save = Object.assign(el('button', 'btn primary', saveWords()), { type: 'submit' });
  const cancel = Object.assign(el('button', '', 'Cancel'), { type: 'button', title: 'Close (Esc)' });
  cancel.onclick = closeVibe;
  line.append(input, save, cancel);

  const presets = el('div', 'vibe-presets');
  const chips = [];
  const syncChips = () => {
    const active = new Set(input.value.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean));
    for (const chip of chips) chip.setAttribute('aria-pressed', String(active.has(chip.dataset.preset.toLowerCase())));
  };
  for (const label of VIBE_PRESETS) {
    const chip = el('button', 'vibe-chip', label);
    chip.type = 'button';
    chip.dataset.preset = label;
    chip.onclick = () => {
      const parts = input.value.split(',').map((t) => t.trim()).filter(Boolean);
      const idx = parts.findIndex((t) => t.toLowerCase() === label.toLowerCase());
      if (idx >= 0) parts.splice(idx, 1);
      else parts.push(label);
      input.value = parts.join(', ');
      if (vibing && vibing.id === s.id) vibing.text = input.value;
      save.textContent = saveWords();
      syncChips();
      input.focus();
    };
    chips.push(chip);
    presets.append(chip);
  }
  syncChips();

  input.oninput = () => {
    if (vibing && vibing.id === s.id) vibing.text = input.value;
    save.textContent = saveWords();
    syncChips();
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    saveVibe(s, input.value);
  };
  form.append(line, presets);
  return form;
}

// ---- Paste YouTube URL quick-grab drawer ----
function lastUsedFolder() {
  const stored = String(localStorage.pinpickLastYtFolder || '').trim();
  if (stored && stored.toLowerCase() !== 'youtube / songs') return stored;
  if (collection) return collection;
  const recent = sounds.map(folderOf).find((f) => f && f !== 'Unsorted' && f.toLowerCase() !== 'youtube / songs' && f.toLowerCase() !== 'songs');
  return recent || '';
}

function paintPasteDest() {
  const last = lastUsedFolder();
  const lastBtn = $('pasteLastBtn');
  lastBtn.hidden = !last;
  if (last) lastBtn.textContent = last;
  if (pasteDest === 'last' && !last) pasteDest = 'songs';
  $('pasteFolderSeg').querySelectorAll('button[data-dest]').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.dest === pasteDest));
  });
  $('pasteFolderInput').hidden = pasteDest !== 'custom';
}

function setPasteStatus(text, tone = '', actions = null) {
  const st = $('pasteStatus');
  st.replaceChildren();
  if (text) st.append(el('span', '', text));
  if (actions && actions.length) {
    const wrap = el('span', 'paste-dup-acts');
    wrap.append(...actions);
    st.append(wrap);
  }
  st.className = `paste-status${tone ? ` ${tone}` : ''}`;
  st.hidden = !text && !(actions && actions.length);
}

function clearPasteDupStatus() {
  const st = $('pasteStatus');
  if (st.querySelector('.paste-dup-acts')) setPasteStatus('');
}

function openPasteDrawer() {
  pasteOpen = true;
  $('pasteDrawer').hidden = false;
  $('pasteYt').setAttribute('aria-expanded', 'true');
  paintPasteDest();
  $('pasteUrl').focus();
}

function closePasteDrawer() {
  pasteOpen = false;
  clearPasteDupStatus();
  $('pasteDrawer').hidden = true;
  $('pasteYt').setAttribute('aria-expanded', 'false');
}

async function runPasteUrl(url, folder, { force = false } = {}) {
  if (pasteBusy) return;
  pasteBusy = true;
  $('pasteSave').disabled = true;
  $('pasteSave').textContent = 'Saving…';
  setPasteStatus('Downloading and tagging MP3…');
  const res = await chrome.runtime
    .sendMessage({ type: 'pinpick:yt-url-mp3', url, folder, ...(force ? { force: true } : {}) })
    .catch((err) => ({ ok: false, error: String((err && err.message) || err) }));
  pasteBusy = false;
  $('pasteSave').disabled = false;
  $('pasteSave').textContent = 'Save MP3';
  if (res && res.duplicate) {
    const where = res.where || whereLabel(res.file, res.folder);
    const acts = [];
    if (res.downloadId != null) {
      const show = el('button', '', 'Show in Finder');
      show.type = 'button';
      show.onclick = async () => {
        const r = await chrome.runtime
          .sendMessage({
            type: 'pinpick:reveal',
            downloadId: res.downloadId,
            from: 'sound',
            how: 'click',
            expect: { file: res.file || '', folder: res.folder || '' },
          })
          .catch(() => null);
        if (r && r.via === 'not found') {
          flash(`Saved in ${where}`);
        }
      };
      acts.push(show);
    }
    const anyway = el('button', '', 'Save anyway');
    anyway.type = 'button';
    anyway.onclick = () => runPasteUrl(url, folder, { force: true });
    acts.push(anyway);
    setPasteStatus(`Already saved in ${where}`, 'warn', acts);
    return;
  }
  if (!res || !res.ok) {
    setPasteStatus((res && res.error) || 'Could not save that YouTube link as MP3.', 'err');
    return;
  }
  if (folder) localStorage.pinpickLastYtFolder = folder;
  $('pasteUrl').value = '';
  setPasteStatus(`Saved ${res.title || res.file || 'MP3'} ✓`, 'ok');
  await load();
}

async function submitPasteUrl(e) {
  e.preventDefault();
  if (pasteBusy) return;
  const url = $('pasteUrl').value.trim();
  if (!url) {
    setPasteStatus('Paste a YouTube link first.', 'err');
    $('pasteUrl').focus();
    return;
  }
  const folder = pasteDest === 'last' ? lastUsedFolder() : pasteDest === 'custom' ? $('pasteFolderInput').value.trim() : '';
  await runPasteUrl(url, folder);
}

// ---- Inline YouTube full-song MP3 picker & batch saver ----
function closeYtPicker() {
  ytPicker = null;
  paint();
}
async function openYtPicker(s, customQuery) {
  const song = songIn(s);
  if (!song) return;
  naming = null;
  const query = String(customQuery != null ? customQuery : [song.title, song.artist, 'official audio'].filter(Boolean).join(' ')).trim();
  const mine = (ytPicker = {
    id: s.id,
    query,
    status: 'loading',
    results: [],
    error: '',
    savingId: '',
    where: (ytPicker && ytPicker.where) || (collection ? 'collection' : 'songs'),
  });
  paint();
  const res = await chrome.runtime
    .sendMessage({
      type: 'pinpick:yt-song-search',
      query,
      title: song.title,
      artist: song.artist,
      ms: s.match && !s.match.none ? s.match.ms : 0,
    })
    .catch((err) => ({ ok: false, error: String((err && err.message) || err) }));
  if (ytPicker !== mine) return;
  if (!res || !res.ok) {
    mine.status = 'error';
    mine.error = (res && res.error) || 'Could not search YouTube';
  } else {
    mine.status = 'ready';
    mine.results = res.results || [];
  }
  paint();
}

async function previewYtMatch(match) {
  const playId = `yt-${match.id}`;
  if (heard && heard.id === playId) {
    if (player.paused) await resume();
    else player.pause();
    return;
  }
  stop();
  waiting = playId;
  paintPlayer();
  const res = await chrome.runtime.sendMessage({ type: 'pinpick:yt-song-preview', videoId: match.id }).catch(() => null);
  if (waiting !== playId) return;
  waiting = '';
  if (!res || !res.ok || !res.url) {
    paintPlayer();
    flash((res && res.error) || 'Could not preview that YouTube audio');
    return;
  }
  await start({ id: playId, title: match.title, note: `${match.channel} · YouTube preview` }, res.url, false).catch(() => {
    stop();
    flash('Could not play that preview here');
  });
}

async function saveYtMatch(s, match, where = 'songs') {
  const song = songIn(s);
  const m = s.match && !s.match.none ? s.match : null;
  if (ytPicker && ytPicker.id === s.id) {
    ytPicker.savingId = match.id;
    paint();
  }
  const res = await chrome.runtime
    .sendMessage({
      type: 'pinpick:yt-song-save',
      soundId: s.id,
      videoId: match.id,
      title: (song && song.title) || match.title,
      artist: (song && song.artist) || match.channel,
      album: (m && m.album) || '',
      coverUrl: (m && m.cover) || '',
      where,
    })
    .catch((err) => ({ ok: false, error: String((err && err.message) || err) }));
  if (ytPicker && ytPicker.id === s.id) ytPicker.savingId = '';
  if (!res || !res.ok) {
    flash((res && res.error) || 'Could not save that MP3');
    paint();
    return false;
  }
  flash(`Saved ${res.file} ✓`);
  if (ytPicker && ytPicker.id === s.id) ytPicker = null;
  await load();
  return true;
}

function ytPanel(s) {
  const box = el('div', 'ytbox');
  const form = el('form', 'line');
  const input = Object.assign(el('input'), { value: ytPicker.query, placeholder: 'Search YouTube for this song', autocomplete: 'off', spellcheck: false });
  input.setAttribute('aria-label', 'YouTube search query');
  input.oninput = () => {
    if (ytPicker && ytPicker.id === s.id) ytPicker.query = input.value;
  };
  const go = Object.assign(el('button', 'btn', 'Search'), { type: 'submit' });
  const close = Object.assign(el('button', '', 'Close'), { type: 'button', title: 'Close (Esc)' });
  close.onclick = closeYtPicker;
  form.onsubmit = (e) => {
    e.preventDefault();
    if (input.value.trim()) openYtPicker(s, input.value.trim());
  };
  form.append(input, go, close);
  box.append(form);

  if (collection) {
    const where = el('div', 'where');
    where.append(el('span', '', 'Save into:'));
    const mk = (key, label) => {
      const b = el('button', '', label);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(ytPicker.where === key));
      b.onclick = () => {
        ytPicker.where = key;
        paint();
      };
      return b;
    };
    where.append(mk('collection', collection), mk('songs', 'YouTube / Songs'));
    box.append(where);
  }

  if (ytPicker.status === 'loading') {
    box.append(el('div', 'yt-status', 'Searching YouTube for the best match…'));
    return box;
  }
  if (ytPicker.status === 'error') {
    box.append(el('div', 'yt-status', ytPicker.error));
    return box;
  }
  if (!ytPicker.results.length) {
    box.append(el('div', 'yt-status', 'No matching videos found. Try adjusting the search above.'));
    return box;
  }

  const list = el('div', 'ytlist');
  for (const r of ytPicker.results) {
    const rowEl = el('div', 'ytrow');
    const hqUrl = `https://i.ytimg.com/vi/${r.id}/hqdefault.jpg`;
    const img = Object.assign(el('img'), {
      src: r.thumb || `https://i.ytimg.com/vi/${r.id}/mqdefault.jpg`,
      alt: '',
      loading: 'lazy',
    });
    img.onerror = () => {
      if (!img.dataset.fallback && img.src !== hqUrl) {
        img.dataset.fallback = '1';
        img.src = hqUrl;
        return;
      }
      img.onerror = null;
      img.src = THUMB_FALLBACK;
    };
    const meta = el('div', 'meta');
    meta.append(el('div', 'yt-title', r.title), el('div', 'yt-by', r.channel));
    const play = el('button', 'round');
    play.type = 'button';
    play.dataset.play = `yt-${r.id}`;
    play.title = 'Play preview';
    play.setAttribute('aria-label', 'Play preview');
    play.innerHTML = icon(PLAY);
    play.onclick = () => previewYtMatch(r);
    const save = el('button', 'btn primary', ytPicker.savingId === r.id ? 'Saving…' : 'Save MP3');
    save.type = 'button';
    save.disabled = !!ytPicker.savingId;
    save.onclick = () => saveYtMatch(s, r, ytPicker.where);
    rowEl.append(img, meta);
    if (r.length) rowEl.append(el('span', 'dur', r.length));
    rowEl.append(play, save);
    list.append(rowEl);
  }
  box.append(list);
  return box;
}

function unsavedSongs() {
  return shown().filter((s) => songIn(s) && !(s.savedMp3 && s.savedMp3.file));
}

function paintBatch() {
  const b = $('batchMp3');
  if (!b) return;
  const label = b.querySelector('.btn-label') || b;
  if (batch) {
    b.hidden = false;
    b.classList.add('batch-stop');
    label.textContent = `Stop (${batch.done}/${batch.total})`;
    b.title = 'Stop downloading full songs';
    return;
  }
  b.classList.remove('batch-stop');
  const todo = unsavedSongs();
  b.hidden = !ytOn || !todo.length;
  label.textContent = `Get ${todo.length} MP3${todo.length === 1 ? '' : 's'}`;
  b.title = 'Find the top YouTube match for each unsaved song and save it as MP3';
}

async function runBatchMp3() {
  if (batch) {
    batch.stop = true;
    flash('Stopping after this song…');
    return;
  }
  const todo = unsavedSongs();
  if (!todo.length) return;
  batch = { stop: false, done: 0, total: todo.length, saved: 0 };
  paintBatch();
  const where = collection ? 'collection' : 'songs';
  for (const s of todo) {
    if (batch.stop) break;
    const song = songIn(s);
    const query = [song.title, song.artist, 'official audio'].filter(Boolean).join(' ');
    const found = await chrome.runtime
      .sendMessage({ type: 'pinpick:yt-song-search', query, title: song.title, artist: song.artist, ms: s.match && !s.match.none ? s.match.ms : 0 })
      .catch(() => null);
    if (batch.stop) break;
    const top = found && found.ok && found.results && found.results[0];
    if (top) {
      const ok = await saveYtMatch(s, top, where);
      if (ok) batch.saved++;
    }
    batch.done++;
    paintBatch();
  }
  const doneMsg = batch.stop ? `Stopped · saved ${batch.saved} MP3${batch.saved === 1 ? '' : 's'}` : `Saved ${batch.saved} of ${batch.total} MP3${batch.total === 1 ? '' : 's'} ✓`;
  batch = null;
  paintBatch();
  flash(doneMsg);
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
  if ($('finderState')) $('finderState').textContent = finder ? 'On' : 'Off';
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
  if (sourceOf(s) === 'youtube') title.append(el('span', 'src-tag', 'YouTube'));
  if (s.vibe) {
    const vb = el('button', 'vibe', s.vibe);
    vb.type = 'button';
    vb.title = 'Edit vibe note';
    vb.onclick = () => (vibing && vibing.id === s.id ? closeVibe() : openVibe(s));
    title.append(vb);
  }
  what.append(title, el('div', 'by', (s.named ? [s.named.artist, `in @${s.artist}'s original audio`] : [s.kind === 'original' && s.artist ? `@${s.artist}` : s.artist, s.kind === 'original' ? 'original audio' : '', s.noSong ? 'no song found' : '']).filter(Boolean).join(' · ')));
  const [last] = s.from || [];
  const vibeBtn = el('button', 'vibe-add', s.vibe ? 'Edit vibe' : '+ Vibe');
  vibeBtn.type = 'button';
  vibeBtn.onclick = () => (vibing && vibing.id === s.id ? closeVibe() : openVibe(s));
  if (last) {
    const whole = last.link === s.url; // saved from the sound's own page
    const from = el('div', 'from used');
    const inDir = last.folder ? ` in ${last.folder}` : '';
    from.append(el('span', '', sourceOf(s) === 'youtube' ? 'Saved as ' : whole ? 'Saved in full as ' : 'Used in '));
    from.append(Object.assign(el('a', '', last.file), { href: last.link, target: '_blank', rel: 'noreferrer', title: sourceOf(s) === 'youtube' ? 'Open on YouTube' : whole ? 'Open the sound on Instagram' : 'Open the post on Instagram' }));
    from.append(el('span', '', `${s.from.length > 1 ? ` and ${s.from.length - 1} more` : ''}${inDir} · ${day(s.savedAt)} · `));
    from.append(vibeBtn);
    what.append(from);
  } else {
    const from = el('div', 'from used');
    from.append(el('span', '', `Saved ${day(s.savedAt || Date.now())} · `), vibeBtn);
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
  if (s.kind === 'original' && (s.from || []).some((f) => /\/p\//.test(f.link))) {
    const name = Object.assign(el('button', '', s.named ? 'Rename' : s.noSong ? 'Try again' : 'Name it'), { title: 'Play it for Shazam, and note which song it is' });
    name.setAttribute('aria-expanded', String(!!naming && naming.id === s.id));
    name.onclick = () => (naming && naming.id === s.id ? stopNaming() : startNaming(s));
    acts.append(name);
  }
  if (song) {
    if (ytOn) {
      const get = el('button', s.savedMp3 ? '' : 'btn primary', s.savedMp3 ? 'Another MP3' : 'Get MP3');
      get.title = 'Find this full song on YouTube and save as MP3';
      get.setAttribute('aria-expanded', String(!!ytPicker && ytPicker.id === s.id));
      get.onclick = () => (ytPicker && ytPicker.id === s.id ? closeYtPicker() : openYtPicker(s));
      acts.append(get);
    }
    const ytLink = Object.assign(el('a', 'btn', 'YouTube'), { href: youtube(song), target: '_blank', rel: 'noreferrer', title: `Search YouTube for “${[song.title, song.artist].filter(Boolean).join(' ')}”` });
    if (ytOn) {
      ytLink.onclick = (e) => {
        e.preventDefault();
        chrome.runtime.sendMessage({ type: 'pinpick:yt-handoff', url: youtube(song), format: 'mp3' }).catch(() => window.open(youtube(song), '_blank'));
      };
    }
    acts.append(ytLink);
  }
  acts.append(copyBtn, Object.assign(el('a', 'btn' + (song && ytOn && !s.savedMp3 ? '' : ' primary'), 'Open'), { href: s.url, target: '_blank', rel: 'noreferrer' }), remove);
  if (reelsOf(s).length) {
    const b = el('button', 'round');
    b.type = 'button';
    b.dataset.play = s.id;
    b.title = 'Play the reel';
    b.setAttribute('aria-label', 'Play the reel');
    b.innerHTML = icon(PLAY);
    b.onclick = () => togglePlay(s);
    li.append(b);
  }
  li.append(what, acts);
  if (song) li.append(fullSong(s, song));
  li.classList.toggle('plays', !!reelsOf(s).length);
  if (naming && naming.id === s.id) li.append(namePanel(s));
  if (vibing && vibing.id === s.id) li.append(vibePanel(s));
  if (ytPicker && ytPicker.id === s.id) li.append(ytPanel(s));
  li.dataset.soundId = s.id;
  return li;
}

function groupedNodes(now) {
  if (sortMode !== 'folder' && sortMode !== 'source') return now.map(row);
  const groups = new Map();
  for (const s of now) {
    const key = sortMode === 'folder' ? folderOf(s) : sourceLabel(s);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  const nodes = [];
  for (const [label, items] of groups) {
    const head = el('li', 'sec-head');
    head.setAttribute('role', 'presentation');
    head.append(el('span', '', label), el('span', '', `${items.length} sound${items.length === 1 ? '' : 's'}`));
    nodes.push(head, ...items.map(row));
  }
  return nodes;
}

function paintVibeFilters() {
  const bar = $('vibeFilters');
  const sec = $('vibesSection');
  const counts = new Map(); // lower -> { label, n }
  let taggedSounds = 0;
  for (const s of sounds) {
    const tags = vibeTagsOf(s);
    if (tags.length) taggedSounds++;
    for (const tag of tags) {
      const key = tag.toLowerCase();
      const cur = counts.get(key);
      if (cur) cur.n++;
      else counts.set(key, { label: tag, n: 1 });
    }
  }
  if (vibeFilter && !counts.has(vibeFilter)) vibeFilter = '';
  bar.hidden = !counts.size;
  if (sec) sec.hidden = !counts.size;
  if (!counts.size) return;
  const chips = [];
  const allBtn = el('button', '', 'All vibes');
  allBtn.type = 'button';
  allBtn.dataset.vibe = '';
  allBtn.dataset.count = String(taggedSounds);
  allBtn.setAttribute('aria-pressed', String(!vibeFilter));
  chips.push(allBtn);
  const sorted = [...counts.entries()].sort((a, b) => b[1].n - a[1].n || a[1].label.localeCompare(b[1].label));
  for (const [key, info] of sorted) {
    const b = el('button', '', info.label);
    b.type = 'button';
    b.dataset.vibe = key;
    b.dataset.count = String(info.n);
    b.setAttribute('aria-pressed', String(vibeFilter === key));
    chips.push(b);
  }
  bar.replaceChildren(...chips);
}

function paint() {
  paintVibeFilters();
  const now = shown();
  const hasSounds = sounds.length > 0;
  $('searchWrap').hidden = !hasSounds;
  $('copyAll').hidden = !hasSounds;
  $('csv').hidden = !hasSounds;
  $('pasteYt').hidden = !ytOn;
  if (!ytOn && pasteOpen) closePasteDrawer();
  if (pasteOpen) paintPasteDest();
  $('finderNote').hidden = !hasSounds;
  $('subtools').hidden = !hasSounds;
  if ($('viewsSection')) $('viewsSection').hidden = !hasSounds;
  const hotTotal = sounds.filter((s) => s.trending).length;
  if ($('hotCount')) {
    $('hotCount').textContent = hotTotal ? String(hotTotal) : '';
    $('hotCount').hidden = !hotTotal;
  }
  const needsTotal = sounds.filter((s) => songIn(s) && !(s.savedMp3 && s.savedMp3.file)).length;
  if ($('needsMp3Count')) {
    $('needsMp3Count').textContent = needsTotal ? String(needsTotal) : '';
    $('needsMp3Count').hidden = !needsTotal;
  }
  $('needsMp3').hidden = !ytOn;
  $('needsMp3').setAttribute('aria-pressed', String(onlyNeedsMp3));
  $('sort').value = sortMode;
  $('srcSeg').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.src === srcFilter)));
  $('countLabel').textContent = isFiltered() ? `${now.length} of ${sounds.length}` : `${sounds.length} sound${sounds.length === 1 ? '' : 's'}`;
  if (!$('copyAll').dataset.copying) {
    const copyLabel = $('copyAll').querySelector('.tool-label') || $('copyAll');
    copyLabel.textContent = copyAllLabel(now.length);
  }
  $('copyAll').disabled = !now.length;
  $('csv').disabled = !now.length;
  $('csv').title = isFiltered() ? 'Save the filtered list as a spreadsheet' : 'Save the list as a spreadsheet';
  $('list').hidden = !now.length;
  const activeEl = document.activeElement;
  const typingNaming = activeEl && activeEl.closest('.naming') && activeEl.selectionStart;
  const typingVibe = activeEl && activeEl.closest('.vibebox') && activeEl.tagName === 'INPUT' && activeEl.selectionStart;
  const typingYt = activeEl && activeEl.closest('.ytbox') && activeEl.tagName === 'INPUT' && activeEl.selectionStart;
  $('list').replaceChildren(...groupedNodes(now));
  const field = $('list').querySelector('.naming input');
  if (field && (typingNaming != null || naming.fresh)) {
    naming.fresh = false;
    field.focus();
    if (typingNaming != null) field.setSelectionRange(typingNaming, typingNaming);
  }
  const vField = $('list').querySelector('.vibebox input');
  if (vField && (typingVibe != null || (vibing && vibing.fresh))) {
    if (vibing) vibing.fresh = false;
    vField.focus();
    if (typingVibe != null) vField.setSelectionRange(typingVibe, typingVibe);
  }
  const ytField = $('list').querySelector('.ytbox input');
  if (ytField && typingYt != null) {
    ytField.focus();
    ytField.setSelectionRange(typingYt, typingYt);
  }
  paintPlayer();
  paintBatch();
  if (ytOn && sounds.length) {
    const namedTotal = sounds.filter((s) => songIn(s)).length;
    const savedTotal = sounds.filter((s) => s.savedMp3 && s.savedMp3.file).length;
    const tracker = namedTotal ? ` · Full MP3s: ${savedTotal} of ${namedTotal} saved.` : '';
    const base = finder
      ? "Song Finder is on: Pinpick looks up each song's title and artist in Apple's catalog."
      : "Turn on Song Finder to get each song's length, a preview and a link to buy it. Pinpick sends song titles and artists to Apple's song search.";
    $('finderNote').textContent = base + tracker;
  }
  $('empty').hidden = !!now.length;
  $('empty').textContent = sounds.length ? 'No sounds match.' : 'Nothing here yet. Save a reel from Instagram or a YouTube song, and the audio shows up here with a link.';
}

async function refreshYouTubeState() {
  ytOn = await chrome.permissions.contains(YOUTUBE).catch(() => false);
  const { pinpickSettings: st = {} } = await chrome.storage.local.get('pinpickSettings');
  collection = st.layout === 'collection' ? String(st.collection || '').trim() : '';
}

function openHashSong() {
  const m = location.hash.match(/^#get=(.+)$/);
  if (!m || !ytOn) return;
  const id = decodeURIComponent(m[1]);
  const s = sounds.find((x) => x.id === id);
  if (!s || !songIn(s)) return;
  history.replaceState(null, '', location.pathname);
  openYtPicker(s);
  requestAnimationFrame(() => {
    const li = $('list').querySelector(`[data-sound-id="${CSS.escape(id)}"]`);
    if (li) li.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
}

async function load() {
  await refreshYouTubeState();
  sounds = (await chrome.storage.local.get('pinpickSounds')).pinpickSounds || [];
  paint();
  openHashSong();
  findSongs();
}
$('pasteYt').addEventListener('click', () => (pasteOpen ? closePasteDrawer() : openPasteDrawer()));
$('pasteClose').addEventListener('click', closePasteDrawer);
$('pasteUrl').addEventListener('input', clearPasteDupStatus);
$('pasteDrawer').addEventListener('submit', submitPasteUrl);
$('pasteFolderSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-dest]');
  if (!b) return;
  pasteDest = b.dataset.dest;
  paintPasteDest();
  if (pasteDest === 'custom') $('pasteFolderInput').focus();
});
$('batchMp3').addEventListener('click', runBatchMp3);
$('sort').addEventListener('change', () => {
  sortMode = $('sort').value;
  localStorage.pinpickSoundSort = sortMode;
  paint();
});
$('srcSeg').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-src]');
  if (!b) return;
  srcFilter = b.dataset.src;
  paint();
});
$('vibeFilters').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-vibe]');
  if (!b) return;
  const next = b.dataset.vibe;
  vibeFilter = next && vibeFilter === next ? '' : next;
  paint();
});
$('needsMp3').addEventListener('click', () => {
  onlyNeedsMp3 = !onlyNeedsMp3;
  paint();
});
window.addEventListener('hashchange', openHashSong);
chrome.permissions.onAdded.addListener(load);
chrome.permissions.onRemoved.addListener(load);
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
$('copyAll').addEventListener('click', () => {
  const list = shown();
  if (!list.length) return;
  copy($('copyAll'), list.map((s) => `${[(songIn(s) || s).title, (songIn(s) || s).artist].filter(Boolean).join(' – ')}\n${s.url}`).join('\n\n'));
});
$('csv').addEventListener('click', () => {
  const list = shown();
  if (!list.length) return;
  // A leading = + - or @ would run as a formula in a spreadsheet.
  const cell = (v) => `"${String(v ?? '').replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
  const entriesOf = (s) => (s.from && s.from.length ? s.from : [{ file: (s.savedMp3 && s.savedMp3.file) || '', link: s.url || '', folder: folderOf(s), at: s.savedAt || Date.now() }]);
  const lines = [['Sound', 'Artist', 'Vibe', 'Source', 'Folder', 'Full length', 'Trending', 'YouTube search', 'Audio link', 'File', 'Post', 'Saved'], ...list.flatMap((s) => entriesOf(s).map((f) => [(songIn(s) || s).title, (songIn(s) || s).artist, s.vibe || '', sourceLabel(s), f.folder || folderOf(s), s.match && s.match.ms ? clock(s.match.ms) : '', s.trending ? 'yes' : '', songIn(s) ? youtube(songIn(s)) : '', s.url, f.file, f.link, new Date(f.at).toISOString().slice(0, 10)]))];
  const a = Object.assign(document.createElement('a'), { download: 'Instagram sounds.csv', href: URL.createObjectURL(new Blob(['\ufeff' + lines.map((l) => l.map(cell).join(',')).join('\r\n')], { type: 'text/csv' })) });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});
chrome.storage.onChanged.addListener((c, area) => area === 'local' && (c.pinpickSounds || c.pinpickSettings) && load());
paintFinder().then(load);
