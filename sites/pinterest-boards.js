// Pinpick boards: save picks to your Pinterest boards the same way Pinterest's own Save button does.
// It runs inside your logged-in Pinterest tab and sends the requests the site itself sends
// (RepinResource to save, BoardPickerBoardsResource to list boards, BoardResource to make one).
// Pinpick never sees or stores your password, and nothing goes anywhere but Pinterest.
(() => {
  'use strict';

  class PinterestError extends Error {
    constructor(message, status = 0, code = null) {
      super(message);
      this.status = status;
      this.code = code;
    }
  }

  function cookie(name) {
    const m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
    return m ? decodeURIComponent(m[1]) : '';
  }

  // Pinterest's app version, read the same way Pinterest's own code reads it.
  let version = '';
  function appVersion() {
    if (version) return version;
    const t = document.getElementById('__PWS_DATA__')?.textContent || '';
    const i = t.indexOf('"appVersion":"');
    if (i >= 0) version = t.slice(i + 14, t.indexOf('"', i + 14));
    return version;
  }

  // true / false when the page says, null when it can't tell. Only a hint: for logged-in visits
  // Pinterest may serve a quick-start page whose data still says logged out, so the board list decides.
  function loggedIn() {
    const t = document.getElementById('__PWS_INITIAL_PROPS__')?.textContent || '';
    if (/"isAuthenticated":true/.test(t)) return true;
    if (/"isAuthenticated":false/.test(t)) return false;
    return null;
  }

  // Send through the page itself when Pinpick's page probe is there (same as Pinterest's own requests);
  // otherwise from here, which shares the page's login.
  const probe = () => Number(document.documentElement.getAttribute('data-pinpick-probe') || 0);

  function send(url, init) {
    if (probe() < 2) {
      return fetch(url, init).then((r) => r.text().then((text) => ({ status: r.status, ok: r.ok, text })));
    }
    return ask('pinpick:pin-call', { url, init });
  }

  // One request/answer round trip with the page probe (pinterest-page.js, in the page's own world).
  function ask(type, payload) {
    return new Promise((resolve, reject) => {
      const id = Math.random().toString(36).slice(2);
      const done = () => {
        clearTimeout(timer);
        document.removeEventListener('pinpick:pin-reply', onReply);
      };
      const onReply = (e) => {
        let r;
        try {
          r = JSON.parse(e.detail);
        } catch (_) {
          return;
        }
        if (!r || r.id !== id) return;
        done();
        if (r.status === 0 && r.error) reject(new Error(r.error));
        else resolve(r);
      };
      const timer = setTimeout(() => {
        done();
        reject(new Error('timed out'));
      }, 30000);
      document.addEventListener('pinpick:pin-reply', onReply);
      document.dispatchEvent(new CustomEvent(type, { detail: JSON.stringify({ id, ...payload }) }));
    });
  }

  // First choice: Pinterest's own request code, run in the page (pinterest-page.js finds it). The request
  // is then exactly what the site's Save button sends, whatever headers Pinterest adds this week.
  const state = { via: '' };
  async function call(resource, method, options) {
    // Only when logged in: for logged-out visitors Pinterest's code sends refusals to the login page.
    if (probe() >= 3 && loggedIn() === true) {
      let r = null;
      try {
        r = await ask('pinpick:pin-resource', { resource, method, options });
      } catch (_) {}
      if (r && !r.noClient) {
        state.via = 'pinterest';
        const err = r.error;
        if (err) {
          const status = err.http_status || err.status || 0;
          let msg = err.message_detail || err.message || '';
          if (status === 401 || status === 403) msg = msg || 'Pinterest refused (are you logged in?)';
          if (status === 429) msg = 'Pinterest asked to slow down';
          throw new PinterestError(msg || `Pinterest said no (${status || 'no answer'})`, status, err.code);
        }
        return r.data;
      }
    }
    state.via = 'direct';
    return callDirect(resource, method, options);
  }

  async function callDirect(resource, method, options) {
    const sourceUrl = location.pathname + location.search;
    const params = new URLSearchParams({ source_url: sourceUrl, data: JSON.stringify({ options, context: {} }) });
    const headers = {
      Accept: 'application/json, text/javascript, */*, q=0.01',
      'X-Requested-With': 'XMLHttpRequest',
      'X-Pinterest-AppState': 'active',
      'X-Pinterest-Source-Url': sourceUrl,
    };
    if (appVersion()) headers['X-APP-VERSION'] = appVersion();
    const csrf = cookie('csrftoken');
    if (csrf) headers['X-CSRFToken'] = csrf;

    let url = `/resource/${resource}/${method}/`;
    const init = { method: 'GET', headers, cache: 'no-store' };
    if (method === 'get') {
      url += `?${params}&_=${Date.now()}`;
    } else {
      init.method = 'POST';
      headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
      init.body = params.toString();
    }

    let res;
    try {
      res = await send(url, init);
    } catch (err) {
      throw new PinterestError('No connection to Pinterest');
    }
    let json = null;
    try {
      json = JSON.parse(res.text);
    } catch (_) {}
    const rr = json && json.resource_response;
    const err = rr && rr.error;
    if (!res.ok || err || !rr) {
      const status = res.status || (err && err.http_status) || 0;
      let msg = (err && (err.message_detail || err.message)) || '';
      if (status === 401 || status === 403) msg = msg || 'Pinterest refused (are you logged in?)';
      if (status === 429) msg = 'Pinterest asked to slow down';
      const e = new PinterestError(msg || `Pinterest said no (${status || 'no answer'})`, status, err && err.code);
      e.detail = String(res.text || '').replace(/\s+/g, ' ').slice(0, 160);
      throw e;
    }
    return rr.data;
  }

  // ---------------------------------------------------------------------------
  // Boards
  // ---------------------------------------------------------------------------
  let cache = null; // { at, boards, recent }

  function coverOf(b) {
    if (b.image_cover_url) return b.image_cover_url;
    if (b.image_thumbnail_url) return b.image_thumbnail_url;
    const imgs = b.images && (b.images['170x'] || b.images['236x'] || Object.values(b.images)[0]);
    const first = Array.isArray(imgs) ? imgs[0] : imgs;
    return (first && first.url) || '';
  }

  function shape(b) {
    return {
      id: String(b.id),
      name: String(b.name),
      secret: b.privacy === 'secret' || b.privacy === 'protected',
      cover: coverOf(b),
    };
  }

  async function list({ fresh = false } = {}) {
    if (!fresh && cache && Date.now() - cache.at < 5 * 60 * 1000) return cache;
    const data = await call('BoardPickerBoardsResource', 'get', { field_set_key: 'board_picker' });
    const raw = (data && (data.all_boards || data.boards)) || (Array.isArray(data) ? data : []);
    const boards = raw.filter((b) => b && b.id && b.name && !b.is_archived).map(shape);
    const recent = ((data && data.boards_shortlist) || []).map((b) => String(b.id));
    cache = { at: Date.now(), boards, recent };
    return cache;
  }

  async function create(name, { secret = true } = {}) {
    const d = await call('BoardResource', 'create', { name, privacy: secret ? 'secret' : 'public', description: '' });
    if (!d || !d.id) throw new PinterestError('The board was not made');
    const board = { id: String(d.id), name: String(d.name || name), secret, cover: '' };
    if (cache) {
      cache.boards = [board, ...cache.boards.filter((b) => b.id !== board.id)];
      cache.recent = [board.id, ...cache.recent];
    }
    return board;
  }

  // Save (repin) one pin to a board. Returns the id of your saved copy.
  let fullFields = false; // set if Pinterest ever wants the longer form
  async function save(pinId, boardId) {
    const short = { board_id: String(boardId), pin_id: String(pinId) };
    const long = { ...short, description: '', title: '', is_buyable_pin: false };
    try {
      const d = await call('RepinResource', 'create', fullFields ? long : short);
      return (d && d.id && String(d.id)) || '';
    } catch (err) {
      // A form complaint (not a login or speed problem): try the longer form once.
      if (fullFields || err.status === 401 || err.status === 403 || err.status === 429 || err.status === 0) throw err;
      fullFields = true;
      const d = await call('RepinResource', 'create', long);
      return (d && d.id && String(d.id)) || '';
    }
  }

  // ---------------------------------------------------------------------------
  // Suggestions: which boards fit a search, or a mix of picks from the home feed
  // ---------------------------------------------------------------------------
  const STOP = new Set(
    'a an and are as at be by for from how i in into is it my of on or our so that the this to was we what when why with you your'.split(' ')
  );
  const norm = (s) =>
    String(s || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  const stem = (w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
  // Words too common in board names to say anything about where a pin belongs.
  const GENERIC = new Set(
    'idea design inspiration inspo aesthetic board stuff thing random misc other new best cool love favorite favourite save saved pin collection'.split(' ')
  );
  const words = (s) =>
    norm(s)
      .split(' ')
      .filter((w) => w.length > 1 && !STOP.has(w))
      .map(stem)
      .filter((w) => !GENERIC.has(w));

  // Boards most likely meant, best first. topic: the search (or ''), texts: what the picks are about.
  function suggest(boards, { topic = '', texts = [] } = {}) {
    const t = norm(topic);
    const topicWords = new Set(words(topic));
    const seen = new Map();
    texts.forEach((x) => new Set(words(x)).forEach((w) => seen.set(w, (seen.get(w) || 0) + 1)));
    const n = Math.max(1, texts.length);
    return boards
      .map((board) => {
        const bw = words(board.name);
        if (t && norm(board.name) === t) return { board, score: 100 };
        if (!bw.length) return { board, score: 0 };
        const byTopic = bw.filter((w) => topicWords.has(w)).length / bw.length;
        const byPins = Math.max(...bw.map((w) => (seen.get(w) || 0) / n)); // share of picks that mention it
        return { board, score: byTopic * 10 + byPins * 6 };
      })
      .filter((x) => x.score > 0.5)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.board);
  }

  function exactMatch(boards, name) {
    const t = norm(name);
    return (t && boards.find((b) => norm(b.name) === t)) || null;
  }

  // A readable name for a pin: its title, else the one Pinterest writes for it, else its description.
  function titleFrom(p) {
    if (!p || typeof p !== 'object') return '';
    const clean = (s) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '');
    const seo = clean(p.seo_title).split(/\s+\|\s+/)[0];
    for (const t of [p.title, p.grid_title, p.closeup_unified_title, seo, p.auto_alt_text, p.seo_alt_text]) {
      const c = clean(t);
      if (c.length > 1 && !/^(pin|image|video|photo)$/i.test(c) && !/^Pin (on|by) /i.test(c)) return c.slice(0, 100);
    }
    return '';
  }

  // A pin's name from Pinterest, for pins picked without one. '' when it can't be had.
  async function pinTitle(id) {
    if (!/^\d+$/.test(String(id || ''))) return '';
    try {
      return titleFrom(await call('PinResource', 'get', { id: String(id), field_set_key: 'detailed' }));
    } catch (_) {
      return '';
    }
  }

  globalThis.PinpickBoards = { pinTitle, titleFrom, list, create, save, suggest, exactMatch, norm, loggedIn, PinterestError, via: () => state.via };
})();
