// Universe in Hand — harp sounds (Freesound samples analysed with CLAP + spectral brightness).
// Same rules as the original harp: sounds sorted dark → bright; the shortest string plays the brightest
// sound and the longest the deepest; pitch within ±1 octave, snapped to a pentatonic scale.

function parseCSV(t) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else if (c !== '\r') f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const h = rows.shift();
  return rows.filter((r) => r.length === h.length).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]])));
}

const PENTA = [0, 2, 4, 7, 9];
function snapPenta(s) {
  const o = Math.floor(s / 12), d = s - o * 12;
  let b = 0;
  for (const p of PENTA.concat(12)) if (Math.abs(p - d) < Math.abs(b - d)) b = p;
  return o * 12 + b;
}

export class HarpAudio {
  constructor(base = '../data/') { this.base = base; this.sounds = []; this.ready = null; this.ctx = null; }

  // must run inside a user gesture (click / key) at least once so the browser allows sound
  unlock() {
    if (!this.ctx) {
      const ctx = this.ctx = new AudioContext();
      this.master = ctx.createGain();
      this.master.gain.value = 0.9;
      // a long, soft reverb tail: space should ring
      const len = ctx.sampleRate * 3.5, ir = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3); }
      const rev = ctx.createConvolver(), wet = ctx.createGain();
      rev.buffer = ir; wet.gain.value = 0.35;
      this.master.connect(ctx.destination);
      this.master.connect(rev).connect(wet).connect(ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.load();
  }

  load() {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      const rows = parseCSV(await (await fetch(this.base + 'sounds_analysis.csv')).text()).filter((r) => r.keep === 'True');
      await Promise.all(rows.map(async (r) => {
        try {
          const buf = await (await fetch(this.base + 'sounds/' + r.file)).arrayBuffer();
          this.sounds.push({ ...r, brightness: +r.brightness, buffer: await this.ctx.decodeAudioData(buf) });
        } catch (_) { /* skip a sound that fails to load */ }
      }));
      this.sounds.sort((a, b) => a.brightness - b.brightness);
    })();
    return this.ready;
  }

  // L = string length on screen, W = screen width (CSS px)
  assign(L, W) {
    const t = Math.min(1, Math.max(0, (L - 0.08 * W) / (0.77 * W)));
    const n = this.sounds.length;
    return { sound: n ? this.sounds[Math.round((1 - t) * (n - 1))] : null, rate: Math.pow(2, snapPenta(Math.round((0.5 - t) * 24)) / 12) };
  }

  /* ---------- synthesised instruments (for the drawn sequencer: every pitch must be exact) ---------- */
  // inst: 'bell' | 'marimba' | 'harp' | 'strings' | 'bass' | 'saw'
  synth(inst, freq, vel = 0.6) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime + 0.005, out = ctx.createGain();
    out.connect(this.master);
    const env = (g, a, peak, d, end = 0.0001) => {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + a);
      g.gain.exponentialRampToValueAtTime(end, t + a + d);
    };
    const osc = (type, f, dest, start = t, stop = t + 4) => {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; o.connect(dest); o.start(start); o.stop(stop); return o;
    };
    if (inst === 'bell') {                      // FM bell: bright attack, long shimmering tail
      const mod = ctx.createGain(); mod.gain.setValueAtTime(freq * 2.2, t); mod.gain.exponentialRampToValueAtTime(freq * 0.1, t + 2.5);
      const car = osc('sine', freq, out, t, t + 3.2);
      osc('sine', freq * 3.5, mod, t, t + 3.2);   // modulator → mod depth → carrier frequency
      mod.connect(car.frequency);
      env(out, 0.004, 0.32 * vel, 3.0);
    } else if (inst === 'marimba') {            // woody: fundamental plus a quickly dying 4th harmonic
      const h = ctx.createGain(); h.connect(out); env(h, 0.002, 0.25 * vel, 0.12);
      osc('sine', freq, out, t, t + 1.4); osc('sine', freq * 4, h, t, t + 0.3);
      env(out, 0.003, 0.5 * vel, 1.1);
    } else if (inst === 'harp') {               // plucked: a filtered triangle that closes as it decays
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(freq * 8, t); f.frequency.exponentialRampToValueAtTime(freq * 1.5, t + 1.2);
      f.connect(out); osc('triangle', freq, f, t, t + 2.2); osc('sine', freq * 2, f, t, t + 2.2);
      env(out, 0.003, 0.4 * vel, 1.9);
    } else if (inst === 'strings') {            // soft pad: detuned saws, slow swell
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = Math.min(4000, freq * 5); f.connect(out);
      for (const dt of [-7, 0, 7]) { const o = osc('sawtooth', freq, f, t, t + 2.6); o.detune.value = dt; }
      out.gain.setValueAtTime(0.0001, t); out.gain.linearRampToValueAtTime(0.09 * vel, t + 0.35); out.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
    } else if (inst === 'bass') {               // round bass an octave down
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 700; f.connect(out);
      osc('sine', freq / 2, f, t, t + 1.3); osc('triangle', freq / 2, f, t, t + 1.3);
      env(out, 0.006, 0.55 * vel, 1.0);
    } else {                                    // saw lead with a filter sweep
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 6;
      f.frequency.setValueAtTime(freq * 10, t); f.frequency.exponentialRampToValueAtTime(freq * 1.2, t + 0.5);
      f.connect(out); osc('sawtooth', freq, f, t, t + 1);
      env(out, 0.004, 0.16 * vel, 0.7);
    }
  }

  play(s, vel) {
    if (!this.ctx || !s.sound) return;
    const n = this.ctx.currentTime, src = this.ctx.createBufferSource();
    src.buffer = s.sound.buffer;
    src.playbackRate.value = s.rate;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vel, n);
    g.gain.exponentialRampToValueAtTime(0.001, n + 3.5);
    src.connect(g).connect(this.master);
    src.start(n);
    src.stop(n + 3.6);
  }
}
