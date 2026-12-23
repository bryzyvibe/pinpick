// Song Finder matching: node songs.cjs <pinpick folder>
require(process.argv[2] + '/songs.js'); const P = globalThis.PinpickSongs; let bad = 0; const eq = (a, b, l) => { const x = JSON.stringify(a) === JSON.stringify(b); if (!x) { bad++; console.log('FAIL', l, a); } else console.log('PASS', l); };
const r = (trackName, artistName) => ({ trackName, artistName, trackViewUrl: 'https://x' }); const t = (res, s) => (P.best(res, s) || {}).trackName + '|' + (P.best(res, s) || {}).artistName;
eq(t([r('A Place For Every Traveler', 'Seba Tellechea'), r("Traveler's Rest", 'Seba Tellechea')], { title: 'Traveler´s Rest', artist: 'Seba Tellechea' }), "Traveler's Rest|Seba Tellechea", 'apostrophes');
eq(P.best([r('Get Down On It', 'Karaoke Stars')], { title: 'Get Down On It', artist: 'Kool & The Gang' }), null, 'a different artist is no match');
eq(t([r('Hello (Remix)', 'Adele'), r('Hello', 'Adele')], { title: 'Hello', artist: 'Adele' }), 'Hello|Adele', 'the original before a remix');
eq(P.parse('Eye of Ra – Mafia In House'), { title: 'Eye of Ra', artist: 'Mafia In House' }, 'dash'); eq(P.parse('Stand by Me by Ben E. King'), { title: 'Stand by Me', artist: 'Ben E. King' }, 'by'); eq(P.parse('Hello'), { title: 'Hello', artist: '' }, 'title only');
Promise.all([['Traveler´s Rest', 'Seba Tellechea'], ['Get Down On It', 'Kool & The Gang']].map(([title, artist]) => P.find({ title, artist }))).then(x => { console.log(x.map(m => m && [m.title, m.artist, m.ms, m.price, !!m.preview].join(' · '))); process.exit(bad || !x.every(Boolean) ? 1 : 0); });
