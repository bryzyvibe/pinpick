// Drives a headless Chrome over its debugging port: load the extension, open tabs, run code, take screenshots.
export const sleep = (ms) => new Promise(r => setTimeout(r, ms));
export async function open(port, ext) {
  for (let i = 0; i < 40; i++) { try { await fetch(`http://127.0.0.1:${port}/json/version`); break; } catch { await sleep(250); } }
  const v = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); const ws = new WebSocket(v.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  const fs = await import('node:fs'); const fake = process.env.FAKE && fs.readFileSync(process.env.FAKE); const fakePlayer = process.env.FAKE_PLAYER && fs.readFileSync(process.env.FAKE_PLAYER);
  const P = new Map(); ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.method === 'Fetch.requestPaused') { const player = fakePlayer && d.params.request.url.includes('/youtubei/v1/player'); ws.send(JSON.stringify({ id: 9e6 + Math.floor(Math.random() * 9e6), sessionId: d.sessionId, method: 'Fetch.fulfillRequest', params: { requestId: d.params.requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: player ? 'application/json' : 'text/html; charset=utf-8' }], body: Buffer.from(player ? fakePlayer : fake).toString('base64') } })); return; } if (P.has(d.id)) { P.get(d.id)(d.result || d); P.delete(d.id); } };
  let n = 0; const call = (method, params = {}, sessionId, ms = 8000) => new Promise((res) => { const id = ++n; P.set(id, res); setTimeout(() => res({ timeout: true }), ms); ws.send(JSON.stringify({ id, method, params, sessionId })); });
  const at = async (t) => { const { sessionId: s } = await call('Target.attachToTarget', { targetId: t, flatten: true }); const P = (m, p, ms) => call(m, p, s, ms); const ev = async (expression, ms) => { const r = await P('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true }, ms); if (r.exceptionDetails) return 'EXC ' + JSON.stringify(r.exceptionDetails).slice(0, 300); return r.result && r.result.value; }; return { P, ev, id: t }; };
  const { id } = await call('Extensions.loadUnpacked', { path: ext }); await sleep(1200);
  const sw = await at((await call('Target.getTargets')).targetInfos.find(t => t.type === 'service_worker' && t.url.includes(id)).targetId);
  const tab = async (url, w = 1280, h = 900) => { const { targetId } = await call('Target.createTarget', { url: 'about:blank' }); const p = await at(targetId); await p.P('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }); if (fake) { await p.P('Fetch.enable', { patterns: [{ urlPattern: process.env.FAKE_URL || 'https://x.com/*' }] }); } await p.P('Page.navigate', { url }, 9000); return p; };
  const shot = async (p, f) => { const s = await p.P('Page.captureScreenshot', { format: 'jpeg', quality: 70 }); if (s.data) fs.writeFileSync(f, Buffer.from(s.data, 'base64')); };
  return { call, at, sw, tab, shot, id };
}
export const ok = (c, l) => console.log(`${c ? 'PASS' : 'FAIL'}  ${l}`);
export const R = `document.getElementById('pinpick-root').shadowRoot`;
