// The .m4a next to an Instagram video, and Save sound.
import fs from 'node:fs';
import { start, ok, sleep } from './common.mjs'; const [,, D, port] = process.argv;
const ls = () => fs.readdirSync(D + '/dl', { recursive: true }).filter(f => /\.\w+$/.test(f)).sort();
const t = await start(D, port, 'https://www.instagram.com/reel/DhQ29Qit7Zu/'); await sleep(4000);
await t.click('[data-act=start]'); await sleep(1000); await t.click('[data-act=all]'); await sleep(700); const tray = await t.get('pinpickTray'); const reel = tray.find(i => i.code === 'DhQ29Qit7Zu');
let r = await t.save([reel]); console.log(r.st, ls()); ok(ls().some(f => /\/01 .*\.m4a$/.test(f)) && ls().some(f => /\/01 .*\.mp4$/.test(f)), 'video and its sound, same name'); ok(/1 video, 1 sound/.test(r.st), 'message says so');
await t.opt.ev(`(() => { const c = $('soundFiles'); c.checked = false; c.dispatchEvent(new Event('change')); })()`); await sleep(500); const before = ls().length; r = await t.save([reel]); ok(ls().length === before + 1 && ls().some(f => /\/02 .*\.mp4$/.test(f)), 'switched off: only the video, numbered 02');
await t.p.ev(`history.pushState({}, '', '/reels/audio/29194780000156116/'); void 0`); await sleep(900); ok(!(await t.q('[data-act=savesound]:not([hidden])')), 'no button before the sound has loaded');
const put = (meta) => t.p.ev(`(() => { document.querySelectorAll('audio').forEach(a => a.remove()); const a = document.createElement('audio'); a.__reactFiberx = { memoizedProps: { metadata: ${JSON.stringify(meta)} }, return: null }; document.body.append(a); })()`);
const own = { audio_asset_id: '29194780000156116', original_audio_title: 'Original audio', ig_artist: { username: 'snowboard.28' }, consumption_info: { is_trending_in_clips: true }, duration_in_ms: 26000, is_original_audio_download_eligible: true, progressive_download_url: reel.videoUrl };
await put({ original_sound_info: own }); await sleep(1200); const label = await t.q('[data-act=savesound]:not([hidden])'); console.log('button', label); ok(label, 'Save sound button shows'); await t.b.shot(t.p, D + '/sel.jpg');
const n = ls().length; await t.click('[data-act=savesound]'); for (let i = 0; i < 40 && ls().length === n; i++) await sleep(250); await sleep(1500); console.log(ls()); ok(ls().some(f => /Sounds .*\/01 @snowboard.28 – Original audio\.m4a$/.test(f)), 'whole sound saved');
const snd = await t.get('pinpickSounds'); ok(snd.length === 2 && snd[0].id === own.audio_asset_id && snd[0].trending, 'both on the Sounds page');
for (const [id, meta, why] of [['111111', { original_sound_info: { ...own, audio_asset_id: '111111', is_original_audio_download_eligible: false } }, 'not offered when Instagram says no'], ['222222', { music_info: { music_asset_info: { title: 'x', progressive_download_url: reel.videoUrl } } }, 'not offered for a licensed song']]) { await t.p.ev(`history.pushState({}, '', '/reels/audio/${id}/'); void 0`); await put(meta); await sleep(1300); ok(!(await t.q('[data-act=savesound]:not([hidden])')), why); }
const s = await t.b.tab(`chrome-extension://${t.b.id}/sounds.html`, 900, 520); await sleep(800); await t.b.shot(s, D + '/sounds.jpg'); process.exit(0);
