// Pinpick: merge a video-only and an audio-only fragmented MP4 (CMAF) into one MP4 with sound.
// No re-encoding: the headers are combined and the media fragments are interleaved by time.
// Works in browsers, extension pages and Node (Uint8Array in, Uint8Array out).
(function (global) {
  'use strict';

  const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'mvex', 'moof', 'traf', 'edts', 'dinf', 'udta']);

  function u32(b, o) {
    return ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
  }
  function setU32(b, o, v) {
    b[o] = (v >>> 24) & 255;
    b[o + 1] = (v >>> 16) & 255;
    b[o + 2] = (v >>> 8) & 255;
    b[o + 3] = v & 255;
  }
  function type(b, o) {
    return String.fromCharCode(b[o + 4], b[o + 5], b[o + 6], b[o + 7]);
  }

  // Parse boxes in b[start, end) -> [{ type, start, size, header }]
  function boxes(b, start = 0, end = b.length) {
    const out = [];
    let o = start;
    while (o + 8 <= end) {
      let size = u32(b, o);
      let header = 8;
      if (size === 1) {
        size = u32(b, o + 8) * 2 ** 32 + u32(b, o + 12);
        header = 16;
      } else if (size === 0) size = end - o;
      if (size < header || o + size > end) break;
      out.push({ type: type(b, o), start: o, size, header });
      o += size;
    }
    return out;
  }

  function child(b, box, t) {
    return boxes(b, box.start + box.header, box.start + box.size).find((x) => x.type === t);
  }
  function children(b, box) {
    return boxes(b, box.start + box.header, box.start + box.size);
  }
  function slice(b, box) {
    return b.slice(box.start, box.start + box.size);
  }

  // Build a box from a type and a list of byte arrays.
  function makeBox(t, parts) {
    const len = 8 + parts.reduce((n, p) => n + p.length, 0);
    const out = new Uint8Array(len);
    setU32(out, 0, len);
    for (let i = 0; i < 4; i++) out[4 + i] = t.charCodeAt(i);
    let o = 8;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  }

  function concat(parts) {
    const len = parts.reduce((n, p) => n + p.length, 0);
    const out = new Uint8Array(len);
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  }

  // Offsets of version/flags-relative fields we need.
  function fullBoxVersion(b, box) {
    return b[box.start + box.header];
  }
  function tkhdTrackIdOffset(b, box) {
    return box.start + box.header + 4 + (fullBoxVersion(b, box) === 1 ? 16 : 8);
  }
  function mdhdTimescale(b, box) {
    return u32(b, box.start + box.header + 4 + (fullBoxVersion(b, box) === 1 ? 16 : 8));
  }
  function mvhdNextTrackIdOffset(b, box) {
    // version(1) flags(3) times(8|16) timescale(4) duration(4|8) rate(4) volume(2) reserved(10) matrix(36) predefined(24)
    const v1 = fullBoxVersion(b, box) === 1;
    return box.start + box.header + 4 + (v1 ? 16 : 8) + 4 + (v1 ? 8 : 4) + 4 + 2 + 10 + 36 + 24;
  }

  function parseTrack(b) {
    const top = boxes(b);
    const ftyp = top.find((x) => x.type === 'ftyp');
    const moov = top.find((x) => x.type === 'moov');
    if (!moov) throw new Error('No moov box');
    const trak = child(b, moov, 'trak');
    const mvex = child(b, moov, 'mvex');
    const tkhd = child(b, trak, 'tkhd');
    const mdhd = child(b, child(b, trak, 'mdia'), 'mdhd');
    const trackId = u32(b, tkhdTrackIdOffset(b, tkhd));
    const timescale = mdhdTimescale(b, mdhd);

    // moof+mdat pairs
    const frags = [];
    for (let i = 0; i < top.length; i++) {
      if (top[i].type !== 'moof') continue;
      const moof = top[i];
      const mdat = top[i + 1] && top[i + 1].type === 'mdat' ? top[i + 1] : null;
      if (!mdat) continue;
      const traf = child(b, moof, 'traf');
      const tfdt = traf && child(b, traf, 'tfdt');
      let t = 0;
      if (tfdt) {
        const o = tfdt.start + tfdt.header + 4;
        t = fullBoxVersion(b, tfdt) === 1 ? u32(b, o) * 2 ** 32 + u32(b, o + 4) : u32(b, o);
      }
      frags.push({ moof, mdat, time: t / timescale });
    }
    return { b, ftyp, moov, trak, mvex, trackId, frags };
  }

  // Rewrite track_ID and rescale tkhd duration into the video movie's timescale (ISO 14496-12).
  function retrackTrak(bytes, newId, fromTs, toTs) {
    const trak = boxes(bytes)[0];
    const tkhd = child(bytes, trak, 'tkhd');
    const idOff = tkhdTrackIdOffset(bytes, tkhd);
    setU32(bytes, idOff, newId);
    if (fromTs && toTs && fromTs !== toTs) {
      const v1 = fullBoxVersion(bytes, tkhd) === 1;
      const durOff = idOff + 8; // skip track_ID(4) + reserved(4)
      if (v1) {
        const dur = u32(bytes, durOff) * 2 ** 32 + u32(bytes, durOff + 4);
        if (dur > 0) {
          const scaled = Math.round((dur / fromTs) * toTs);
          setU32(bytes, durOff, Math.floor(scaled / 2 ** 32));
          setU32(bytes, durOff + 4, scaled >>> 0);
        }
      } else {
        const dur = u32(bytes, durOff);
        if (dur > 0) setU32(bytes, durOff, Math.min(0xffffffff, Math.round((dur / fromTs) * toTs)));
      }
    }
  }
  function retrackTrex(bytes, newId) {
    const trex = boxes(bytes)[0];
    setU32(bytes, trex.start + trex.header + 4, newId);
  }
  function retrackMoof(bytes, newId, seq) {
    const moof = boxes(bytes)[0];
    for (const c of children(bytes, moof)) {
      if (c.type === 'mfhd') setU32(bytes, c.start + c.header + 4, seq);
      if (c.type === 'traf') {
        const tfhd = child(bytes, c, 'tfhd');
        if (tfhd && newId != null) setU32(bytes, tfhd.start + tfhd.header + 4, newId);
      }
    }
  }

  function mux(videoBytes, audioBytes) {
    const V = parseTrack(videoBytes);
    const A = parseTrack(audioBytes);
    if (!V.frags.length || !A.frags.length) throw new Error('Not a fragmented MP4');
    const vb = V.b;
    const ab = A.b;
    const audioId = A.trackId === V.trackId ? V.trackId + 1 : A.trackId;

    // ---- moov: video's moov with the audio trak and trex added ----
    const tsOf = (b, mv) => (mv ? u32(b, mv.start + mv.header + 4 + (fullBoxVersion(b, mv) === 1 ? 16 : 8)) : 0);
    const vMvhd = child(vb, V.moov, 'mvhd');
    const aMvhd = child(ab, A.moov, 'mvhd');
    const moovParts = [];
    for (const c of children(vb, V.moov)) {
      if (c.type === 'mvhd') {
        const mvhd = slice(vb, c);
        const off = mvhdNextTrackIdOffset(mvhd, boxes(mvhd)[0]);
        setU32(mvhd, off, Math.max(V.trackId, audioId) + 1);
        moovParts.push(mvhd);
      } else if (c.type === 'trak') {
        moovParts.push(slice(vb, c));
        const atrak = slice(ab, A.trak);
        retrackTrak(atrak, audioId, tsOf(ab, aMvhd), tsOf(vb, vMvhd));
        moovParts.push(atrak);
      } else if (c.type === 'mvex') {
        const mvexParts = [];
        let mehdV = null;
        for (const m of children(vb, c)) {
          if (m.type === 'mehd') mehdV = m;
          else mvexParts.push(slice(vb, m));
        }
        // Keep the longer of the two overall durations.
        if (mehdV) {
          const mehd = slice(vb, mehdV);
          const aMehd = A.mvex && child(ab, A.mvex, 'mehd');
          const durOf = (b, box) =>
            fullBoxVersion(b, box) === 1
              ? u32(b, box.start + box.header + 4) * 2 ** 32 + u32(b, box.start + box.header + 8)
              : u32(b, box.start + box.header + 4);
          if (aMehd && fullBoxVersion(mehd, boxes(mehd)[0]) === 0) {
            const vDur = durOf(vb, mehdV) / tsOf(vb, vMvhd);
            const aDur = durOf(ab, aMehd) / tsOf(ab, aMvhd);
            if (aDur > vDur) setU32(mehd, 12, Math.round(aDur * tsOf(vb, vMvhd)));
          }
          mvexParts.unshift(mehd);
        }
        const atrex = A.mvex && boxes(ab, A.mvex.start + A.mvex.header, A.mvex.start + A.mvex.size).find((x) => x.type === 'trex');
        if (atrex) {
          const t = slice(ab, atrex);
          retrackTrex(t, audioId);
          mvexParts.push(t);
        }
        moovParts.push(makeBox('mvex', mvexParts));
      } else {
        moovParts.push(slice(vb, c)); // udta etc.
      }
    }
    const moov = makeBox('moov', moovParts);

    // ---- fragments, interleaved by time (sidx/free boxes dropped: their offsets no longer apply) ----
    const frags = [
      ...V.frags.map((f) => ({ ...f, b: vb, id: null })),
      ...A.frags.map((f) => ({ ...f, b: ab, id: audioId === A.trackId ? null : audioId })),
    ].sort((x, y) => x.time - y.time);

    const out = [V.ftyp ? slice(vb, V.ftyp) : new Uint8Array(0), moov];
    frags.forEach((f, i) => {
      const moof = slice(f.b, f.moof);
      retrackMoof(moof, f.id, i + 1);
      out.push(moof, f.b.subarray(f.mdat.start, f.mdat.start + f.mdat.size));
    });
    return concat(out);
  }

  // The sound of an MP4 as its own M4A file: the same audio, copied out, nothing re-encoded.
  function extractAudio(b) {
    const top = boxes(b);
    const moov = top.find((x) => x.type === 'moov');
    if (!moov || top.some((x) => x.type === 'moof')) throw new Error('Not a plain MP4');
    const inside = (box, ...path) => path.reduce((at, t) => at && child(b, at, t), box);
    const trak = children(b, moov).find((x) => {
      const hdlr = x.type === 'trak' && inside(x, 'mdia', 'hdlr');
      return hdlr && type(b, hdlr.start + hdlr.header + 4) === 'soun';
    });
    if (!trak) throw new Error('No sound in this video');
    const stbl = inside(trak, 'mdia', 'minf', 'stbl');
    const table = (t) => {
      const x = child(b, stbl, t);
      return x && { at: x.start + x.header + 4, n: u32(b, x.start + x.header + 4) };
    };

    // Where each chunk of sound sits in the file, and how long it is.
    const stsc = table('stsc');
    const stsz = table('stsz');
    const stco = table('stco');
    const at = stco || table('co64');
    const sizeOf = (i) => stsz.n || u32(b, stsz.at + 8 + i * 4);
    const chunks = [];
    for (let c = 0, run = 0, sample = 0; c < at.n; c++) {
      while (run + 1 < stsc.n && u32(b, stsc.at + 4 + (run + 1) * 12) <= c + 1) run++;
      let size = 0;
      for (let k = u32(b, stsc.at + 4 + run * 12 + 4); k > 0; k--) size += sizeOf(sample++);
      const o = at.at + 4 + c * (stco ? 4 : 8);
      const start = stco ? u32(b, o) : u32(b, o) * 2 ** 32 + u32(b, o + 4);
      if (start + size > b.length) throw new Error('The video is cut short');
      chunks.push(b.subarray(start, start + size));
    }

    // The same headers with only the sound's track, pointing at the chunks' new places.
    const offsets = new Uint8Array(8 + chunks.length * 4);
    setU32(offsets, 4, chunks.length);
    const copy = (box) => {
      if (box.type === 'stco' || box.type === 'co64') return makeBox('stco', [offsets]);
      if (!CONTAINERS.has(box.type) || box.type === 'udta') return slice(b, box);
      return makeBox(box.type, children(b, box).filter((x) => x.type !== 'tref').map(copy));
    };
    const mvhd = slice(b, child(b, moov, 'mvhd'));
    const tkhd = child(b, trak, 'tkhd');
    if (mvhd[8] === 0 && fullBoxVersion(b, tkhd) === 0) setU32(mvhd, 24, u32(b, tkhd.start + tkhd.header + 20)); // the sound's own length
    const head = () => makeBox('moov', [mvhd, copy(trak)]);
    const ftyp = makeBox('ftyp', [Uint8Array.from('M4A \0\0\0\0M4A mp42isom', (c) => c.charCodeAt(0))]);
    let place = ftyp.length + head().length + 8;
    chunks.forEach((c, i) => {
      setU32(offsets, 8 + i * 4, place);
      place += c.length;
    });
    return concat([ftyp, head(), makeBox('mdat', chunks)]);
  }

  const api = { mux, extractAudio, boxes };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.PinpickMux = api;
})(typeof self !== 'undefined' ? self : this);
