// Pinpick page probe — runs in the page's own JavaScript world (content scripts can't see it).
// Pinterest already knows each tile's video address; this reads it from the tile's React data so
// Pinpick can start a hover preview (or a download) instantly instead of looking it up.
//
// Protocol (DOM only, works across worlds):
//   content.js marks a tile with  data-pinpick-ask  and fires  'pinpick:annotate'  on document;
//   this script answers synchronously with  data-pinpick-v="<video url or empty>".
(() => {
  // Versioned, so an update can add to a copy already running in an open tab.
  if (window.__pinpickProbe >= 4) return;
  const prev = Number(window.__pinpickProbe || 0); // an older copy may already run in this tab
  const firstCopy = !prev;
  window.__pinpickProbe = 4;
  document.documentElement.setAttribute('data-pinpick-probe', '4');

  const VIDEO_URL = /^https:\/\/v\d*\.pinimg\.com\/videos\/.+\.(?:m3u8|mp4)(?:\?.*)?$/i;

  function scanValue(value, depth, seen) {
    if (value == null || depth > 3) return null;
    if (typeof value === 'string') return VIDEO_URL.test(value) ? value : null;
    if (typeof value !== 'object' || seen.has(value)) return null;
    if (value.$$typeof || value instanceof Node || typeof value.then === 'function') return null;
    seen.add(value);
    for (const key in value) {
      if (key === 'children' || key === '_owner' || key === 'ref') continue;
      let found = null;
      try {
        found = scanValue(value[key], depth + 1, seen);
      } catch (_) {}
      if (found) return found;
    }
    return null;
  }

  function videoUrlFor(tile) {
    const fiberKey = Object.keys(tile).find((k) => k.startsWith('__reactFiber'));
    if (!fiberKey) return '';
    // A playing <video> knows its own address too.
    const stack = [tile[fiberKey].child];
    const seen = new WeakSet();
    let visited = 0;
    while (stack.length && visited < 400) {
      const fiber = stack.pop();
      if (!fiber) continue;
      visited++;
      if (fiber.memoizedProps) {
        const found = scanValue(fiber.memoizedProps, 0, seen);
        if (found) return found;
      }
      stack.push(fiber.sibling, fiber.child);
    }
    return '';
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

  // The pin's own data in the tile (logged-in grids carry its title).
  function titleForTile(tile) {
    const fiberKey = Object.keys(tile).find((k) => k.startsWith('__reactFiber'));
    if (!fiberKey) return '';
    const stack = [tile[fiberKey]];
    let visited = 0;
    while (stack.length && visited < 400) {
      const fiber = stack.pop();
      if (!fiber) continue;
      visited++;
      const props = fiber.memoizedProps;
      if (props && typeof props === 'object') {
        for (const key in props) {
          const v = props[key];
          if (v && typeof v === 'object' && !Array.isArray(v) && ('grid_title' in v || 'seo_title' in v || 'auto_alt_text' in v)) {
            const t = titleFrom(v);
            if (t) return t;
          }
        }
      }
      stack.push(fiber.sibling, fiber.child);
    }
    return '';
  }
  if (prev < 4) document.addEventListener('pinpick:title', () => {
    document.querySelectorAll('[data-pinpick-ask-t]').forEach((tile) => {
      tile.removeAttribute('data-pinpick-ask-t');
      let t = '';
      try {
        t = titleForTile(tile);
      } catch (_) {}
      tile.setAttribute('data-pinpick-t', t);
    });
  });

  // Board saving (pinterest-boards.js): send Pinterest's own /resource/ requests from the page itself, so they
  // are exactly what the site's Save button sends. Only /resource/ addresses on this site.
  if (prev < 2) document.addEventListener('pinpick:pin-call', (e) => {
    let req;
    try {
      req = JSON.parse(e.detail);
    } catch (_) {
      return;
    }
    if (!req || typeof req.url !== 'string' || !req.url.startsWith('/resource/')) return;
    const reply = (o) => document.dispatchEvent(new CustomEvent('pinpick:pin-reply', { detail: JSON.stringify({ id: req.id, ...o }) }));
    fetch(req.url, { ...req.init, credentials: 'same-origin' }).then(
      (res) => res.text().then((text) => reply({ status: res.status, ok: res.ok, text })),
      (err) => reply({ status: 0, ok: false, error: String(err) })
    );
  });

  // Pinterest's own request client (the one behind its Save button), found in the site's loaded code.
  let client;
  function pinterestClient() {
    if (client !== undefined) return client;
    client = null;
    try {
      const jsonp = self.modernJsonp;
      if (!jsonp || typeof jsonp.push !== 'function') return client;
      let req = null;
      jsonp.push([[`pinpick-${Date.now()}`], {}, (r) => (req = r)]);
      if (!req || !req.m) return client;
      for (const id of Object.keys(req.m)) {
        let src = '';
        try {
          src = Function.prototype.toString.call(req.m[id]);
        } catch (_) {
          continue;
        }
        if (!src.includes('getAjaxParams') || !src.includes('callCreate')) continue;
        const ex = req(id);
        for (const k of Object.keys(ex || {})) {
          const v = ex[k];
          if (typeof v === 'function' && typeof v.create === 'function' && v.prototype && typeof v.prototype.callCreate === 'function') {
            client = v;
            return client;
          }
        }
      }
    } catch (_) {}
    return client;
  }

  document.addEventListener('pinpick:pin-resource', (e) => {
    let req;
    try {
      req = JSON.parse(e.detail);
    } catch (_) {
      return;
    }
    const reply = (o) => document.dispatchEvent(new CustomEvent('pinpick:pin-reply', { detail: JSON.stringify({ id: req.id, ...o }) }));
    const Resource = pinterestClient();
    if (!Resource || !/^[A-Za-z]+Resource$/.test(req.resource || '')) return reply({ noClient: true });
    const errOf = (x) => ({
      message: (x && (x.message_detail || x.message)) || String(x || 'error'),
      message_detail: x && x.message_detail,
      http_status: (x && (x.http_status || x.httpStatus || x.status)) || 0,
      code: x && x.code,
    });
    let p;
    try {
      const r = Resource.create(req.resource, req.options || {});
      p = req.method === 'get' ? r.callGet() : r.callCreate({ showError: false });
    } catch (err) {
      return reply({ noClient: true });
    }
    Promise.resolve(p).then(
      (res) => {
        const rr = res && res.resource_response;
        if (!rr) return reply({ error: { message: 'Unexpected answer from Pinterest', http_status: 0 } });
        if (rr.error) return reply({ error: errOf(rr.error) });
        reply({ data: rr.data === undefined ? null : rr.data });
      },
      (err) => reply({ error: errOf(err) })
    );
  });

  // An older copy in this tab already answers tile questions; only add what's new.
  if (!firstCopy) return;

  document.addEventListener('pinpick:annotate', () => {
    document.querySelectorAll('[data-pinpick-ask]').forEach((tile) => {
      tile.removeAttribute('data-pinpick-ask');
      let url = '';
      try {
        url = videoUrlFor(tile);
      } catch (_) {}
      tile.setAttribute('data-pinpick-v', url);
    });
  });
})();
