// Universe in Hand — the Ember Stage soundtrack: an electronic track synthesised live in the browser.
// 128 BPM in A minor, built for big swings: a quiet intro with a heartbeat, a groove, a LONG build (16 bars)
// that gets denser and higher until three beats of total silence, then a reversed swell and the drop.
// Song form (bars): intro 0–7 · groove 8–15 · build 16–31 · DROP 32–47 · break 48–55 · build 56–63 ·
// DROP 64–79, then it loops from the break. Every hit is scheduled slightly ahead on the audio clock and also
// posted as an event, so the visuals land exactly on the beat.

const BPM = 128, STEP = 60 / BPM / 4;            // one 16th note
const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);
const CHORDS = [[57, 60, 64], [53, 57, 60], [55, 60, 64], [55, 59, 62]];   // Am – F – C – G
const ROOTS = [33, 29, 36, 31];
const STABS = [0, 3, 6, 10, 12, 14];             // the lead's syncopated chord stabs (16th steps)
// the fight (after YOUR TURN): A phrygian, darker — Am – Bb – Am – G
const F_CHORDS = [[57, 60, 64], [58, 62, 65], [57, 60, 64], [55, 59, 62]];
const F_ROOTS = [33, 34, 33, 31];
const F_ARP = [0, 1, 2, 1, 0, 2, 1, 2, 0, 1, 2, 3, 2, 1, 0, 2];   // which chord note on each 16th (3 = the root up an octave)
export const SONG_LEN = 80, LOOP_FROM = 48, FIRST_DROP = 32;

export function sectionOf(b) {
  if (b < 8) return { name: 'intro', k: b / 8 };
  if (b < 16) return { name: 'groove', k: (b - 8) / 8 };
  if (b < 32) return { name: 'build', start: 16, len: 16, i: b - 16, rem: 32 - b, k: (b - 16) / 16 };
  if (b < 48) return { name: 'drop', k: (b - 32) / 16, i: b - 32 };
  if (b < 56) return { name: 'break', k: (b - 48) / 8 };
  if (b < 64) return { name: 'build', start: 56, len: 8, i: b - 56, rem: 64 - b, k: (b - 56) / 8 };
  return { name: 'drop', k: (b - 64) / 16, i: b - 64 };
}

export class Music {
  constructor(ctx) {
    this.ctx = ctx;
    this.events = [];
    const c = ctx;
    this.out = c.createGain(); this.out.gain.value = 0;
    this.level = c.createGain(); this.level.gain.value = 0.6;        // the song's loudness: quiet parts, loud drops
    this.filter = c.createBiquadFilter(); this.filter.type = 'lowpass'; this.filter.frequency.value = 20000; this.filter.Q.value = 0.8;
    this.comp = c.createDynamicsCompressor();
    this.comp.threshold.value = -12; this.comp.ratio.value = 4; this.comp.attack.value = 0.004; this.comp.release.value = 0.2;
    this.level.connect(this.out);
    this.out.connect(this.filter).connect(this.comp).connect(c.destination);
    this.drums = c.createGain(); this.drums.gain.value = 0.9; this.drums.connect(this.level);
    this.duck = c.createGain(); this.duck.connect(this.level);
    this.padF = c.createBiquadFilter(); this.padF.type = 'lowpass'; this.padF.frequency.value = 900; this.padF.Q.value = 2;
    this.padF.connect(this.duck);
    // grit for the drop's bass
    this.dist = c.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = i / 511.5 - 1; curve[i] = Math.tanh(x * 4) * 0.8; }
    this.dist.curve = curve; this.dist.oversample = '2x';
    this.dist.connect(this.duck);
    const len = c.sampleRate * 2.6, ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6); }
    this.verb = c.createConvolver(); this.verb.buffer = ir;
    const wet = c.createGain(); wet.gain.value = 0.32;
    this.verb.connect(wet).connect(this.level);
    const nb = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), nd = nb.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    this.noiseBuf = nb;
    this.shift = 0;
    this.holding = false;
    this.variant = 'show';            // 'fight' once the colossus is yours
  }

  start() {
    const c = this.ctx;
    this.step = 0;
    this.t0 = c.currentTime + 0.15;
    this.next = this.t0;
    this.out.gain.cancelScheduledValues(c.currentTime);
    this.out.gain.setValueAtTime(0.0001, c.currentTime);
    this.out.gain.exponentialRampToValueAtTime(0.9, c.currentTime + 1.2);
    clearInterval(this.timer);
    this.timer = setInterval(() => this.schedule(), 25);
    this.schedule();
  }

  stop() {
    clearInterval(this.timer); this.timer = null;
    if (this.auraG) this.auraG.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
    const c = this.ctx, g = this.out.gain;
    g.cancelScheduledValues(c.currentTime);
    g.setValueAtTime(g.value, c.currentTime);
    g.linearRampToValueAtTime(0, c.currentTime + 0.6);
    this.events = [];
  }

  songBar(abs) {
    const b = abs + this.shift;
    return b < SONG_LEN ? b : LOOP_FROM + ((b - LOOP_FROM) % (SONG_LEN - LOOP_FROM));
  }

  // where the music is right now (what you hear, not what is being scheduled)
  now() {
    const t = (this.ctx.currentTime - this.t0) / (STEP * 16);
    const abs = Math.max(0, Math.floor(t)), f = Math.max(0, t - abs);
    const b = this.songBar(abs), s = sectionOf(b);
    const k = s.name === 'build' ? (s.i + f) / s.len : s.k;
    return { bar: b, frac: f, beat: Math.floor(f * 4), section: s.name, k, rem: s.rem, silent: s.name === 'build' && s.rem === 1 && f < 0.75 };
  }

  // both fists: the music is held under a closing filter with a rising noise; open hands: the drop comes next bar
  hold(on) {
    if (on === this.holding) return;
    this.holding = on;
    const c = this.ctx, f = this.filter.frequency, t = c.currentTime;
    f.cancelScheduledValues(t); f.setValueAtTime(f.value, t);
    if (on) {
      f.exponentialRampToValueAtTime(320, t + 2.5);
      this.holdRiser = this.riser(t, 8, 0.5);
    } else {
      f.exponentialRampToValueAtTime(20000, t + 0.08);
      if (this.holdRiser) { try { this.holdRiser.stop(t + 0.05); } catch (_) { /* ended */ } this.holdRiser = null; }
      this.dropNext();
    }
  }

  dropNext() { this.shift = FIRST_DROP - Math.ceil(this.step / 16); }

  schedule() {
    const c = this.ctx;
    while (this.next < c.currentTime + 0.14) {
      this.play(this.step, this.next);
      this.step++;
      this.next += STEP;
    }
  }

  post(t, type, extra) { this.events.push({ t, type, ...extra }); }

  // everything that happens on one 16th step
  play(i, t) {
    const abs = Math.floor(i / 16), s = i % 16, b = this.songBar(abs), sec = sectionOf(b);
    const fight = this.variant === 'fight';
    const chord = (fight ? F_CHORDS : CHORDS)[b % 4], root = (fight ? F_ROOTS : ROOTS)[b % 4], name = sec.name;
    const silentBar = name === 'build' && sec.rem === 1;
    if (s === 0) {
      this.post(t, 'bar', { bar: b, section: name });
      // loudness of each part: the swings are the point
      const lv = { intro: 0.5, groove: 0.68, build: 0.68 + 0.22 * sec.k, drop: 1.0, break: 0.5 }[name];
      if (name === 'drop') this.level.gain.setValueAtTime(lv, t); else this.level.gain.setTargetAtTime(lv, t, 0.4);
    }
    if (s % 4 === 0) this.post(t, 'beat', { bar: b, beat: s / 4 });

    // ---- the silent bar before a drop: three empty beats, then a reversed swell into the downbeat ----
    if (silentBar) {
      if (s === 0) this.post(t, 'silence');
      if (s === 12) { this.swell(t, STEP * 4); this.post(t, 'swell'); }
      return;
    }

    // pad: a chord every bar
    if (s === 0) this.pad(t, fight ? chord.map((n) => n - 12) : chord, STEP * 16, name === 'intro' ? 0.6 : name === 'drop' ? 0.45 : fight ? 1.3 : 1);
    if (s === 0) {
      const cut = name === 'intro' ? 450 + sec.k * 700 : name === 'build' ? 800 + sec.k * 6000 : name === 'break' ? 650 : name === 'drop' ? 3500 : 1500;
      this.padF.frequency.setTargetAtTime(cut, t, 0.6);
    }

    // ---- drums ----
    if (name === 'intro' || name === 'break') {
      // a heartbeat: lub-dub
      if (s === 0) { this.kick(t, 0.45); this.post(t, 'kick', { section: name, v: 0.5 }); }
      if (s === 3) { this.kick(t, 0.3); this.post(t, 'kick', { section: name, v: 0.3 }); }
    }
    let kickNow = false;
    const drop2 = name === 'drop' && b >= 64;
    if (name === 'groove' || (name === 'drop' && !drop2)) kickNow = s % 4 === 0;
    if (drop2 && !fight) kickNow = s === 0 || s === 6 || s === 10 || (s === 14 && b % 2 === 1);   // the second drop breaks the beat
    if (fight && name === 'drop') kickNow = s % 4 === 0;
    if (name === 'build') {
      const rem = sec.rem;
      kickNow = rem > 4 ? s % 4 === 0 : rem > 2 ? s % 2 === 0 : s % 2 === 0 || (s >= 8);   // the kick doubles, then rolls
    }
    if (kickNow) {
      const v = name === 'drop' ? 1 : name === 'build' ? 0.7 + 0.25 * sec.k : 0.8;
      this.kick(t, v);
      this.post(t, 'kick', { section: name, v });
    }
    // hats
    if ((name === 'intro' && b >= 4) || name === 'groove' || name === 'build' || name === 'drop') {
      if (s % 2 === 0) this.hat(t, false, name === 'intro' ? 0.1 : 0.2);
      if (name === 'drop' && s % 4 === 2) this.hat(t, true, 0.22);
      if (fight && name === 'drop' && s % 2 === 1) this.hat(t, false, 0.12);
      if (fight && name === 'drop' && (s === 6 || s === 14)) { this.metal(t, b % 2 ? 1 : 0.7); this.post(t, 'metal'); }
      if (name === 'build' && sec.rem <= 4 && s % 2 === 1) this.hat(t, false, 0.14);
    }
    if (name === 'break' && s % 2 === 0 && b % 2 === 1) this.hat(t, false, 0.06);
    const fill = name === 'drop' && sec.i % 4 === 3 && s >= 12;
    if ((name === 'groove' || name === 'drop') && (s === 4 || s === 12) && !fill) { this.clap(t); this.post(t, 'clap'); }
    if (drop2 && !fight && (s === 7 || s === 15)) this.snare(t, 0.3, 1.1);
    if (fight && name === 'break' && s === 8 && b % 2 === 0) this.metal(t, 0.4);
    if (fill) {                                          // a drum fill into every 4th bar
      this.snare(t, 0.55 + 0.1 * (s - 12), 1 + 0.08 * (s - 12));
      this.tom(t, [210, 165, 130, 98][s - 12]);
      this.post(t, 'fill', { n: s - 12 });
    }
    if (name === 'drop' && sec.i % 8 === 7 && s === 12) this.swell(t, STEP * 4);   // a rush into each 8th bar

    // ---- the build: a snare roll that keeps doubling and rising in pitch, risers on top ----
    if (name === 'build') {
      const p = sec.k, rem = sec.rem;
      const every = rem === 2 ? 1 : rem <= 4 ? 1 : p < 0.25 ? 4 : p < 0.5 ? 2 : 1;
      if (s % every === 0) {
        const v = 0.2 + 0.7 * p, pitch = 1 + 1.4 * p;
        this.snare(t, v, pitch);
        if (rem === 2) this.snare(t + STEP / 2, v, pitch * 1.1);      // 32nds at the very end
        this.post(t, 'snare', { v, p });
      }
      if (sec.i === 0 && s === 0) this.riser(t, STEP * 16 * (sec.len - 1), 0.35);
      if (rem === 3 && s === 0) this.riser(t, STEP * 16 * 2, 0.4, 2000);
      if (rem === 4 && s === 0) this.siren(t, STEP * 16 * 3);
    }
    if (name === 'drop' && sec.i === 0 && s === 0) { this.impact(t); this.post(t, 'impact'); }
    if (name === 'drop' && sec.i > 0 && sec.i % 8 === 0 && s === 0) { this.crash(t, 0.35); this.post(t, 'crash'); }

    // ---- bass: rolling off-beats, gritty and doubled by a sub in the drop ----
    if (name === 'groove' || name === 'drop' || (name === 'build' && sec.rem > 4)) {
      const drop = name === 'drop';
      if (!drop && s % 4 === 2) this.bass(t, root + 12, STEP * 1.8, 700, false);
      if (drop && fight) {                             // the fight: a rolling techno bass on every 16th between the kicks
        if (s % 4 !== 0) this.bass(t, root + 12 + (s % 4 === 3 ? 12 : 0), STEP * 0.85, 900 + 500 * sec.k, true);
        if (s % 4 === 0) this.sub(t, root, STEP * 3.6);
      } else if (drop && s % 4 === 0) {                       // a wobbling, growling bass: 8ths or triplets, bar by bar
        this.wobble(t, root + 12, STEP * 4, b % 2 ? 3 : 2);
        this.sub(t, root, STEP * 3.6);
      }
    }

    // ---- lead: chord stabs in the drop, a soft arpeggio in the break ----
    if (name === 'drop' && fight) {
      const notes = [...chord.map((n) => n + 12), chord[0] + 24];
      this.lead(t, [notes[F_ARP[s]]], STEP * 0.9, 0.55 + 0.25 * sec.k);
      if (s % 4 === 0) this.post(t, 'stab');
    } else if (name === 'drop' && STABS.includes(s)) { this.lead(t, chord.map((n) => n + 12), STEP * 1.5, 1); this.lead(t, [chord[0] + 24, chord[2] + 24], STEP * 1.2, 0.55); this.post(t, 'stab'); }
    if (name === 'break' && !fight) {
      const notes = [...chord.map((n) => n + 12), chord[0] + 24];
      this.lead(t, [notes[(s + b) % 4]], STEP * 1.2, 0.35);
      if (s % 4 === 0) this.post(t, 'arp');
    }
    if (kickNow) {
      const g = this.duck.gain;
      g.cancelScheduledValues(t);
      g.setValueAtTime(0.15, t);
      g.linearRampToValueAtTime(1, t + STEP * 2.6);
    }
  }

  // a hit played right now, off the grid: when you yank the colossus's forearm. pan: -1 left … 1 right
  accent(power = 1, pan = 0) {
    const c = this.ctx, t = c.currentTime + 0.005;
    const p = c.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); p.connect(this.out);
    const g = c.createGain(); g.connect(p);
    // body: a deep thump
    const o = c.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(130, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.25);
    o.connect(g); o.start(t); o.stop(t + 0.6);
    this.env(g, t, 0.003, 0.9 * power, 0.5);
    // crack: a burst of filtered noise
    const n = this.noise(t, 0.35), bp = c.createBiquadFilter(), ng = c.createGain();
    bp.type = 'bandpass'; bp.frequency.value = 2400; bp.Q.value = 0.6;
    n.connect(bp).connect(ng); ng.connect(p); ng.connect(this.verb);
    this.env(ng, t, 0.002, 0.5 * power, 0.25);
    // ring: two inharmonic partials, like struck metal inside the stone
    for (const [f, v] of [[420, 0.12], [1137, 0.07]]) {
      const m = c.createOscillator(), mg = c.createGain();
      m.type = 'sine'; m.frequency.value = f * (0.95 + Math.random() * 0.1);
      m.connect(mg); mg.connect(p); mg.connect(this.verb);
      this.env(mg, t, 0.002, v * power, 0.9);
      m.start(t); m.stop(t + 1);
    }
  }

  // your punch landing: a deep hit and glass breaking
  punch(power = 1, pan = 0) {
    this.accent(power * 1.3, pan);
    const c = this.ctx, t = c.currentTime + 0.01;
    const p = c.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan)); p.connect(this.out);
    const n = this.noise(t, 0.6), hp = c.createBiquadFilter(), g = c.createGain();
    hp.type = 'highpass'; hp.frequency.value = 4500;
    n.connect(hp).connect(g); g.connect(p); g.connect(this.verb);
    this.env(g, t, 0.001, 0.45 * power, 0.5);
    for (let i = 0; i < 7; i++) {                       // shards tinkling
      const o = c.createOscillator(), og = c.createGain(), ti = t + 0.03 + Math.random() * 0.35;
      o.type = 'sine'; o.frequency.value = 2500 + Math.random() * 4500;
      o.connect(og); og.connect(p); og.connect(this.verb);
      this.env(og, ti, 0.001, 0.05 * power, 0.12 + Math.random() * 0.2);
      o.start(ti); o.stop(ti + 0.4);
    }
  }

  // an uppercut: the punch plus a whoosh flying upward
  upper(power = 1, pan = 0) {
    this.punch(power, pan);
    this.whoosh(this.ctx.currentTime, 400, 6000, 0.35, 0.35 * power);
  }
  whoosh(t, from, to, dur, v) {
    const c = this.ctx, n = this.noise(t, dur), bp = c.createBiquadFilter(), g = c.createGain();
    bp.type = 'bandpass'; bp.Q.value = 2.5;
    bp.frequency.setValueAtTime(from, t); bp.frequency.exponentialRampToValueAtTime(to, t + dur);
    n.connect(bp).connect(g); g.connect(this.out); g.connect(this.verb);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v, t + dur * 0.6); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  }
  // both fists at once: a deep boom and a rushing wave
  boom(power = 1) {
    const c = this.ctx, t = c.currentTime + 0.01, o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(24, t + 1.2);
    o.connect(g); g.connect(this.out);
    this.env(g, t, 0.004, 1.0 * power, 1.3);
    o.start(t); o.stop(t + 1.5);
    this.whoosh(t, 200, 2500, 1.1, 0.4 * power);
  }
  // each hit in a combo: a blip that climbs with the count
  comboTick(n) {
    const c = this.ctx, t = c.currentTime + 0.02, o = c.createOscillator(), g = c.createGain();
    o.type = 'triangle'; o.frequency.value = 660 * Math.pow(2, Math.min(24, ((n - 1) % 12) * 2) / 12);
    o.connect(g); g.connect(this.out); g.connect(this.verb);
    this.env(g, t, 0.003, 0.07, 0.18);
    o.start(t); o.stop(t + 0.25);
  }
  // laser storm: a volley of zaps across the stereo field
  storm() {
    const c = this.ctx, t0 = c.currentTime + 0.02;
    for (let i = 0; i < 10; i++) {
      const t = t0 + i * STEP, o = c.createOscillator(), g = c.createGain(), p = c.createStereoPanner();
      o.type = 'sawtooth'; o.frequency.setValueAtTime(3200 - i * 120, t); o.frequency.exponentialRampToValueAtTime(140, t + 0.14);
      p.pan.value = i % 2 ? 0.7 : -0.7;
      o.connect(g).connect(p); p.connect(this.out); p.connect(this.verb);
      this.env(g, t, 0.002, 0.09, 0.14);
      o.start(t); o.stop(t + 0.2);
    }
  }
  // the screen shatters: a long glass collapse over a boom
  shatter() {
    const c = this.ctx, t = c.currentTime + 0.01;
    this.punch(1.5, 0);
    const n = this.noise(t, 1.9), hp = c.createBiquadFilter(), g = c.createGain();
    hp.type = 'highpass'; hp.frequency.value = 3500;
    n.connect(hp).connect(g); g.connect(this.out); g.connect(this.verb);
    this.env(g, t, 0.002, 0.5, 1.8);
    for (let i = 0; i < 22; i++) {
      const o = c.createOscillator(), og = c.createGain(), ti = t + 0.05 + Math.pow(Math.random(), 1.5) * 1.6;
      o.type = 'sine'; o.frequency.value = 1800 + Math.random() * 5500;
      o.connect(og); og.connect(this.out); og.connect(this.verb);
      this.env(og, ti, 0.001, 0.05, 0.1 + Math.random() * 0.25);
      o.start(ti); o.stop(ti + 0.4);
    }
    this.impact(t);
    this.whoosh(t + 0.3, 300, 9000, 1.6, 0.3);
  }
  // supernova: everything at once, and a long falling roar
  supernova() {
    const c = this.ctx, t = c.currentTime + 0.01;
    this.impact(t); this.crash(t, 0.9);
    const o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(48, t); o.frequency.exponentialRampToValueAtTime(20, t + 3);
    o.connect(g); g.connect(this.out);
    this.env(g, t, 0.01, 0.9, 3.2);
    o.start(t); o.stop(t + 3.4);
    this.whoosh(t, 9000, 160, 4, 0.45);
  }
  // tearing it open: a shimmering chord that swells while you hold your hands apart
  aura(level) {
    const c = this.ctx;
    if (!this.auraG) {
      if (level < 0.01) return;
      this.auraG = c.createGain(); this.auraG.gain.value = 0;
      const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 3000;
      f.connect(this.auraG); this.auraG.connect(this.out); this.auraG.connect(this.verb);
      for (const [m, det] of [[57, -8], [64, 7], [69, -5], [72, 9], [76, 0]]) {
        const o = c.createOscillator(), lfo = c.createOscillator(), lg = c.createGain();
        o.type = 'triangle'; o.frequency.value = midi(m); o.detune.value = det;
        lfo.frequency.value = 4 + Math.random() * 3; lg.gain.value = 6; lfo.connect(lg).connect(o.detune);
        o.connect(f); o.start(); lfo.start();
      }
    }
    this.auraG.gain.setTargetAtTime(0.06 * level, c.currentTime, 0.1);
  }

  /* ---------- instruments ---------- */
  // a metallic hit: inharmonic partials, like a struck girder
  metal(t, v) {
    const c = this.ctx, g = c.createGain();
    g.connect(this.drums); g.connect(this.verb);
    for (const [f, a] of [[540, 0.18], [1290, 0.12], [2210, 0.08], [3570, 0.05]]) {
      const o = c.createOscillator(), og = c.createGain();
      o.type = 'square'; o.frequency.value = f;
      o.connect(og).connect(g);
      this.env(og, t, 0.001, a * v, 0.18);
      o.start(t); o.stop(t + 0.25);
    }
    g.gain.value = 0.6;
  }
  tom(t, f) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 0.6, t + 0.2);
    o.connect(g).connect(this.drums);
    this.env(g, t, 0.002, 0.6, 0.25);
    o.start(t); o.stop(t + 0.3);
  }
  // a growling bass whose filter opens and closes `per` times per beat
  wobble(t, m, dur, per) {
    const c = this.ctx, f = c.createBiquadFilter(), g = c.createGain();
    f.type = 'lowpass'; f.Q.value = 9; f.frequency.value = 900;
    const lfo = c.createOscillator(), depth = c.createGain();
    lfo.type = 'sine'; lfo.frequency.value = per / (STEP * 4); depth.gain.value = 750;
    lfo.connect(depth).connect(f.frequency);
    f.connect(g).connect(this.dist);
    for (const [type, mul, det] of [['sawtooth', 1, -12], ['sawtooth', 1, 12], ['square', 0.5, 0]]) {
      const o = c.createOscillator(); o.type = type; o.frequency.value = midi(m) * mul; o.detune.value = det;
      o.connect(f); o.start(t); o.stop(t + dur + 0.05);
    }
    lfo.start(t); lfo.stop(t + dur + 0.05);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.26, t + 0.01);
    g.gain.setValueAtTime(0.26, t + dur * 0.85);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  }
  // an alarm sliding up two octaves over the end of a build
  siren(t, dur) {
    const c = this.ctx, o = c.createOscillator(), o2 = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain();
    o.type = 'sawtooth'; o2.type = 'square';
    o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(880, t + dur);
    o2.frequency.setValueAtTime(221.5, t); o2.frequency.exponentialRampToValueAtTime(884, t + dur);
    f.type = 'bandpass'; f.Q.value = 2; f.frequency.setValueAtTime(600, t); f.frequency.exponentialRampToValueAtTime(5000, t + dur);
    o.connect(f); o2.connect(f); f.connect(g); g.connect(this.level); g.connect(this.verb);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.12, t + dur);
    g.gain.setValueAtTime(0.0001, t + dur + 0.01);
    o.start(t); o2.start(t); o.stop(t + dur + 0.05); o2.stop(t + dur + 0.05);
  }
  noise(t, dur) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.start(t, Math.random() * 1.5, dur + 0.05);
    return src;
  }
  env(g, t, a, peak, d) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  }
  kick(t, v) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(170, t);
    o.frequency.exponentialRampToValueAtTime(44, t + 0.09);
    o.connect(g).connect(this.drums);
    g.gain.setValueAtTime(1.15 * v, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    o.start(t); o.stop(t + 0.52);
    const n = this.noise(t, 0.02), hp = c.createBiquadFilter(), ng = c.createGain();
    hp.type = 'highpass'; hp.frequency.value = 3000;
    n.connect(hp).connect(ng).connect(this.drums);
    this.env(ng, t, 0.001, 0.3 * v, 0.015);
  }
  hat(t, open, v) {
    const c = this.ctx, n = this.noise(t, open ? 0.3 : 0.06), hp = c.createBiquadFilter(), g = c.createGain();
    hp.type = 'highpass'; hp.frequency.value = open ? 7000 : 8500;
    n.connect(hp).connect(g).connect(this.drums);
    this.env(g, t, 0.001, v, open ? 0.24 : 0.045);
  }
  clap(t) {
    const c = this.ctx, bp = c.createBiquadFilter(), g = c.createGain();
    bp.type = 'bandpass'; bp.frequency.value = 1300; bp.Q.value = 0.9;
    bp.connect(g); g.connect(this.drums); g.connect(this.verb);
    for (const d of [0, 0.011, 0.022]) { const n = this.noise(t + d, 0.2); n.connect(bp); }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.55, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
  }
  snare(t, v, pitch = 1) {
    const c = this.ctx, n = this.noise(t, 0.15), bp = c.createBiquadFilter(), g = c.createGain();
    bp.type = 'bandpass'; bp.frequency.value = 1900 * pitch; bp.Q.value = 0.7;
    n.connect(bp).connect(g); g.connect(this.drums); g.connect(this.verb);
    this.env(g, t, 0.001, 0.4 * v, 0.11);
    const o = c.createOscillator(), og = c.createGain();
    o.type = 'triangle'; o.frequency.setValueAtTime(220 * pitch, t); o.frequency.exponentialRampToValueAtTime(160 * pitch, t + 0.08);
    o.connect(og).connect(this.drums);
    this.env(og, t, 0.001, 0.25 * v, 0.08);
    o.start(t); o.stop(t + 0.12);
  }
  riser(t, dur, v, from = 300) {
    const c = this.ctx, src = c.createBufferSource(), bp = c.createBiquadFilter(), g = c.createGain();
    src.buffer = this.noiseBuf; src.loop = true;
    bp.type = 'bandpass'; bp.Q.value = 3;
    bp.frequency.setValueAtTime(from, t); bp.frequency.exponentialRampToValueAtTime(11000, t + dur);
    src.connect(bp).connect(g); g.connect(this.level); g.connect(this.verb);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(v, t + dur);
    g.gain.setValueAtTime(0.0001, t + dur + 0.01);
    src.start(t); src.stop(t + dur + 0.05);
    return src;
  }
  // a reversed cymbal: silence swelling up into the downbeat
  swell(t, dur) {
    const c = this.ctx, n = this.noise(t, dur), hp = c.createBiquadFilter(), g = c.createGain();
    hp.type = 'highpass'; hp.frequency.setValueAtTime(9000, t); hp.frequency.exponentialRampToValueAtTime(2500, t + dur);
    n.connect(hp).connect(g); g.connect(this.level); g.connect(this.verb);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.7, t + dur - 0.01);
    g.gain.setValueAtTime(0.0001, t + dur);
  }
  impact(t) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(95, t); o.frequency.exponentialRampToValueAtTime(26, t + 1.6);
    o.connect(g).connect(this.drums);
    this.env(g, t, 0.005, 1.2, 1.9);
    o.start(t); o.stop(t + 2.1);
    this.crash(t, 0.6);
  }
  crash(t, v) {
    const c = this.ctx, n = this.noise(t, 1.9), hp = c.createBiquadFilter(), g = c.createGain();
    hp.type = 'highpass'; hp.frequency.value = 4500;
    n.connect(hp).connect(g); g.connect(this.level); g.connect(this.verb);
    this.env(g, t, 0.002, v, 1.8);
  }
  bass(t, m, dur, cut, grit) {
    const c = this.ctx, f = c.createBiquadFilter(), g = c.createGain();
    f.type = 'lowpass'; f.Q.value = 6;
    f.frequency.setValueAtTime(cut * 2.2, t); f.frequency.exponentialRampToValueAtTime(cut * 0.5, t + dur);
    f.connect(g).connect(grit ? this.dist : this.duck);
    for (const [type, mul, det] of [['sawtooth', 1, -9], ['sawtooth', 1, 9], ['square', 0.5, 0]]) {
      const o = c.createOscillator(); o.type = type; o.frequency.value = midi(m) * mul; o.detune.value = det;
      o.connect(f); o.start(t); o.stop(t + dur + 0.05);
    }
    const peak = grit ? 0.22 : 0.32;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.005);
    g.gain.setValueAtTime(peak, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  }
  sub(t, m, dur) {
    const c = this.ctx, o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.value = midi(m);
    o.connect(g).connect(this.duck);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.start(t); o.stop(t + dur + 0.05);
  }
  pad(t, chord, dur, v) {
    const c = this.ctx, g = c.createGain();
    g.connect(this.padF); g.connect(this.verb);
    for (const n of chord) for (const det of [-12, 12]) {
      const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = midi(n); o.detune.value = det;
      o.connect(g); o.start(t); o.stop(t + dur + 0.6);
    }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.045 * v, t + 0.35);
    g.gain.setValueAtTime(0.045 * v, t + dur - 0.1);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.5);
  }
  lead(t, notes, dur, v) {
    const c = this.ctx, f = c.createBiquadFilter(), g = c.createGain();
    f.type = 'lowpass'; f.frequency.setValueAtTime(7000, t); f.frequency.exponentialRampToValueAtTime(1400, t + dur);
    f.connect(g); g.connect(this.duck); g.connect(this.verb);
    for (const n of notes) for (const det of [-16, 0, 16]) {
      const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = midi(n); o.detune.value = det;
      o.connect(f); o.start(t); o.stop(t + dur + 0.1);
    }
    this.env(g, t, 0.004, 0.07 * v, dur);
  }
}
