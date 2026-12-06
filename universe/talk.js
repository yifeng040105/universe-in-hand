// Universe in Hand — Kharon: talk with a great mind from history.
// Entering Kharon, one figure is chosen at random and appears as a glowing presence among the old suns.
// Just speak: your words are recorded and written down by Whisper running locally in app.py (/api/stt; the
// browser's own recognition is the fallback), app.py asks Claude to answer in the
// figure's voice (/api/talk), and the answer is read aloud by the browser's speech synthesis.
// Ask "Who are you?" to find out who it is. Say "someone else" (or a name: "Can I talk to Newton?") to meet
// someone new; that is decided here, without asking Claude. The conversation is in English.
import * as THREE from 'three';
import { rng, glowSprite, starMaterial, pointsFrom } from './stars.js?v=26';
import { dimWorld } from './harp.js?v=26';


// ids must match FIGURES in app.py; voice picks a male or female speech-synthesis voice.
// tts: the Kokoro voice (two joined by '+' are blended; am_santa lends an older, warmer timbre); deep: playback rate,
// below 1 a little deeper and slower. pitch / rate shape the browser voice used when Kokoro is unavailable.
export const FIGURES = [
  { id: 'newton', tts: 'bm_george+bm_fable', deep: 0.94, zh: '牛顿', en: 'Isaac Newton', voice: 'male', pitch: 0.72, rate: 0.86, color: [1.0, 0.82, 0.5] },
  { id: 'einstein', tts: 'am_santa+bm_lewis', deep: 0.92, zh: '爱因斯坦', en: 'Albert Einstein', voice: 'male', pitch: 0.66, rate: 0.84, color: [0.75, 0.85, 1.0] },
  { id: 'galileo', tts: 'bm_fable+am_santa', deep: 0.93, zh: '伽利略', en: 'Galileo Galilei', voice: 'male', pitch: 0.7, rate: 0.86, color: [1.0, 0.7, 0.45] },
  { id: 'curie', tts: 'bf_emma', deep: 0.97, zh: '居里夫人', en: 'Marie Curie', voice: 'female', pitch: 0.88, rate: 0.9, color: [0.6, 1.0, 0.8] },
  { id: 'hawking', tts: 'bm_daniel', deep: 1.0, zh: '霍金', en: 'Stephen Hawking', voice: 'male', pitch: 0.95, rate: 0.95, color: [0.7, 0.6, 1.0] },
  { id: 'kepler', tts: 'bm_lewis', deep: 0.97, zh: '开普勒', en: 'Johannes Kepler', voice: 'male', pitch: 0.85, rate: 0.92, color: [1.0, 0.9, 0.6] },
  { id: 'zhangheng', tts: 'am_eric+am_santa', deep: 0.94, zh: '张衡', en: 'Zhang Heng', voice: 'male', pitch: 0.74, rate: 0.86, color: [1.0, 0.6, 0.5] },
  { id: 'sagan', tts: 'am_michael', deep: 1.0, zh: '卡尔·萨根', en: 'Carl Sagan', voice: 'male', pitch: 0.9, rate: 0.92, color: [0.55, 0.8, 1.0] },
  { id: 'tesla', tts: 'am_onyx+bm_george', deep: 0.96, zh: '特斯拉', en: 'Nikola Tesla', voice: 'male', pitch: 0.74, rate: 0.88, color: [0.6, 0.9, 1.0] },
  { id: 'davinci', tts: 'am_santa+bm_george', deep: 0.92, zh: '达·芬奇', en: 'Leonardo da Vinci', voice: 'male', pitch: 0.66, rate: 0.84, color: [1.0, 0.78, 0.55] },
];
const SEND_PAUSE_MS = 1200;     // silence after speech before the sentence is sent
const ERRORS = {
  no_key: 'No Claude API key on this computer. Set ANTHROPIC_API_KEY, then restart app.py.',
  no_sdk: 'The anthropic Python package is missing. Run: pip install anthropic',
  busy: 'Too many requests right now. Try again in a moment.',
  offline: 'Could not reach Claude. Check the internet connection.',
};

export class Talk {
  constructor({ scene, camera, canvas }) {
    this.scene = scene; this.camera = camera;
    this.cv = canvas; this.cx = canvas.getContext('2d');
    this.hands = []; this.handsAt = 0;
    this.group = new THREE.Group();
    this.group.visible = false;
    scene.add(this.group);
    this.materials = [];
    this.maxHands = 1;          // hands only press buttons here
    this.active = false;
    this.ui = {
      root: document.getElementById('talkUi'), name: document.getElementById('talkName'),
      state: document.getElementById('talkState'), you: document.getElementById('talkYou'), them: document.getElementById('talkThem'),
    };
    this.tip = `Just speak (in English). Ask “Who are you?” to find out who is here, then talk about anything<br>
      <span>Say “I'd like to talk to someone else”, or a name (“Can I talk to Newton?”), to meet someone new ·
      To leave, pinch thumb, index and middle finger together and hold it on the button</span>`;
    if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => { this.voices = speechSynthesis.getVoices(); };
  }

  /* ---------- entering / leaving ---------- */
  viewFor(w) {
    const C = new THREE.Vector3(...w.pos), R = w.radius;
    const U = new THREE.Vector3(0, 1, 0).applyEuler(w.group.rotation).normalize();
    const X = new THREE.Vector3(1, 0, 0).applyEuler(w.group.rotation).normalize();
    return { pos: C.clone().addScaledVector(X, R * 1.25).addScaledVector(U, R * 0.35), target: C.clone() };
  }

  start(w, view) {
    this.stop();
    this.world = w; this.active = true; this.group.visible = true;
    dimWorld(w, 0.55);
    // the presence floats a little in front of the camera, just above the middle of the screen
    const cam = this.camera;
    const f = view.target.clone().sub(view.pos).normalize();
    const up = new THREE.Vector3(0, 1, 0).addScaledVector(f, -f.y).normalize();
    this.center = view.pos.clone().addScaledVector(f, 90).addScaledVector(up, 6);
    this.build();
    document.body.classList.add('in-talk');
    this.meet();
    this.listen();
  }

  stop() {
    this.active = false;
    this.listening = false;
    try { this.rec && this.rec.abort(); } catch (_) { /* already stopped */ }
    this.closeMic();
    this.stopVoice(); this.speaking = false;
    if (this.world) dimWorld(this.world, 1);
    this.world = null;
    if (this.presence) {
      this.presence.traverse((o) => { o.geometry && o.geometry.dispose(); o.material && o.material.dispose(); });
      this.group.remove(this.presence);
      this.presence = null;
    }
    this.group.visible = false;
    if (this.cx) this.cx.clearRect(0, 0, innerWidth, innerHeight);
    document.body.classList.remove('in-talk');
  }

  // "Clear": a new visitor from history, a fresh conversation
  clear() {
    if (!this.active) return;
    this.stopVoice(); this.speaking = false; this.busy = false;
    this.meet();
    this.listen();
  }

  // hands only press buttons here (hands.js does the pressing); we just show where the hand is
  setHands(list, now) { this.hands = list; this.handsAt = now; }

  meet(id) {
    const pool = FIGURES.filter((f) => !this.fig || f.id !== this.fig.id);
    this.fig = FIGURES.find((f) => f.id === id) || pool[Math.floor(Math.random() * pool.length)];
    this.messages = [];
    this.revealed = false;
    this.busy = false;
    this.tint(this.fig.color);
    this.ui.name.textContent = 'A voice in Kharon';
    this.ui.you.textContent = '';
    this.ui.them.textContent = '';
    this.setState('Listening… say “Who are you?”');
  }

  /* ---------- the glowing presence ---------- */
  build() {
    const g = this.presence = new THREE.Group();
    g.position.copy(this.center);
    this.core = glowSprite([1, 1, 1], 9, 2.6, [[0, 1], [0.15, 0.7], [0.4, 0.15], [1, 0]]);
    this.halo = glowSprite([1, 1, 1], 34, 0.45, [[0, 1], [0.3, 0.35], [1, 0]]);
    g.add(this.halo, this.core);
    // a slow swarm of tiny stars around it
    const r = rng(77), n = 700;
    const A = { pos: new Float32Array(n * 3), col: new Float32Array(n * 3), size: new Float32Array(n) };
    for (let i = 0; i < n; i++) {
      const u = r() * 2 - 1, th = r() * Math.PI * 2, rad = 4 + 14 * Math.pow(r(), 1.8);
      const s = Math.sqrt(1 - u * u);
      A.pos.set([Math.cos(th) * s * rad, u * rad * 0.8, Math.sin(th) * s * rad], i * 3);
      const k = 0.4 + 1.2 * Math.pow(r(), 3);
      A.col.set([k, k, k], i * 3);
      A.size[i] = 0.25 + 0.6 * Math.pow(r(), 4);
    }
    this.swarmMat = starMaterial();
    this.swarm = pointsFrom(A, this.swarmMat);
    this.swarmBase = A.col.slice();
    g.add(this.swarm);
    this.materials.length = 0;
    this.materials.push(this.swarmMat);
    if (this.onMaterials) this.onMaterials(this.swarmMat);
    this.group.add(g);
    this.level = 0;
  }

  tint(c) {
    if (!this.presence) return;
    this.core.material.color.setRGB(c[0], c[1], c[2]).multiplyScalar(2.6);
    this.halo.material.color.setRGB(c[0], c[1], c[2]).multiplyScalar(0.45);
    const col = this.swarm.geometry.attributes.color, b = this.swarmBase;
    for (let i = 0; i < col.count; i++) col.setXYZ(i, b[i * 3] * c[0], b[i * 3 + 1] * c[1], b[i * 3 + 2] * c[2]);
    col.needsUpdate = true;
  }

  update(dt, now) {
    if (!this.active || !this.presence) return;
    const t = now / 1000;
    // speaking: a lively pulse (kicked by each spoken word); listening: a slow breath
    const target = this.speaking ? 0.55 + 0.25 * Math.sin(t * 11) : this.busy ? 0.3 + 0.2 * Math.sin(t * 4) : 0.12 + 0.08 * Math.sin(t * 1.4);
    this.level += (target + (this.kick || 0) - this.level) * Math.min(1, dt * 8);
    this.kick = (this.kick || 0) * Math.exp(-dt * 6);
    this.fade = Math.max(0, (this.fade || 0) - dt * 0.8);
    const arrive = 1 - 0.85 * Math.sin(Math.PI * Math.min(1, this.fade));   // dips, then comes back
    this.core.material.opacity = this.halo.material.opacity = arrive;
    this.core.scale.setScalar(9 * (1 + 0.6 * this.level));
    this.halo.scale.setScalar(34 * (1 + 0.35 * this.level));
    this.swarm.rotation.y += dt * (0.08 + 0.5 * this.level);
    this.swarm.rotation.x = Math.sin(t * 0.2) * 0.2;
    this.swarm.scale.setScalar(1 + 0.25 * this.level);
  }

  /* ---------- listening: the mic is recorded here, cut into sentences, and Whisper in app.py writes them down ---------- */
  listen() {
    if (this.noWhisper) return this.listenBrowser();
    this.listening = true;
    this.listenAt = performance.now();
    this.utt = null; this.pre = []; this.loud = 0;
    if (!this.mic) this.openMic();
    else if (this.mic.ctx && this.mic.ctx.state === 'suspended') this.mic.ctx.resume();
    if (!this.busy && !this.speaking && !/Someone new/.test(this.ui.state.textContent)) this.setState(this.revealed ? 'Listening…' : 'Listening… say “Who are you?”');
  }

  async openMic() {
    this.mic = { opening: true };
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (!this.active) { stream.getTracks().forEach((t) => t.stop()); this.mic = null; return; }
      const ctx = new AudioContext({ sampleRate: 16000 });     // Whisper wants 16 kHz mono
      const src = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(1024, 1, 1);
      const mute = ctx.createGain(); mute.gain.value = 0;       // the processor must reach the output to run; silently
      src.connect(proc); proc.connect(mute); mute.connect(ctx.destination);
      proc.onaudioprocess = (e) => this.onAudio(e.inputBuffer.getChannelData(0), ctx.sampleRate);
      this.mic = { stream, ctx, proc };
      if (ctx.state === 'suspended') {
        ctx.resume();
        // a browser may keep audio off until the page is touched once
        const wake = () => { ctx.resume(); if (this.outCtx) this.outCtx.resume(); removeEventListener('pointerdown', wake); removeEventListener('keydown', wake); };
        addEventListener('pointerdown', wake); addEventListener('keydown', wake);
        setTimeout(() => { if (ctx.state === 'suspended' && this.active) this.setState('Click once anywhere to turn the microphone on.'); }, 800);
      }
    } catch (_) {
      this.mic = null; this.listening = false;
      this.setState('Microphone blocked: allow it in the address bar, then re-enter.');
    }
  }

  closeMic() {
    const m = this.mic; this.mic = null; this.utt = null;
    if (!m || m.opening) return;
    try { m.proc.onaudioprocess = null; m.stream.getTracks().forEach((t) => t.stop()); m.ctx.close(); } catch (_) { /* already closed */ }
  }

  // a simple voice detector: a sentence starts when the level rises well above the room's noise, and ends
  // after ~0.8 s of quiet. A little audio from just before the start is kept so the first word isn't clipped.
  onAudio(x, rate) {
    if (!this.listening || this.busy || this.speaking || performance.now() - this.listenAt < 300) { this.utt = null; this.pre = []; this.loud = 0; return; }
    let s = 0;
    for (let i = 0; i < x.length; i++) s += x[i] * x[i];
    const rms = Math.sqrt(s / x.length), sec = x.length / rate, chunk = new Float32Array(x);
    const thr = Math.max(0.012, (this.noise || 0.005) * 3.2);
    if (!this.utt) {
      this.pre.push(chunk);
      if (this.pre.length > 7) this.pre.shift();                 // ~0.45 s pre-roll
      if (rms > thr) {
        if (++this.loud >= 3) { this.utt = { chunks: this.pre, quiet: 0, dur: this.pre.length * sec, voiced: 0 }; this.pre = []; }
      } else {
        this.loud = 0;
        this.noise = this.noise ? this.noise * 0.97 + rms * 0.03 : rms;
      }
      return;
    }
    const u = this.utt;
    u.chunks.push(chunk); u.dur += sec;
    if (rms > thr * 0.7) { u.quiet = 0; u.voiced += sec; } else u.quiet += sec;
    this.kick = Math.min(0.4, rms * 6);
    if (u.voiced > 0.25 && !/Hearing/.test(this.ui.state.textContent)) this.setState('Hearing…');
    if (u.quiet > 0.8 || u.dur > 15) {
      this.utt = null;
      if (u.voiced > 0.25) this.transcribe(u.chunks, rate);
      else if (/Hearing/.test(this.ui.state.textContent)) this.setState('Listening…');
    }
  }

  async transcribe(chunks, rate) {
    const all = new Float32Array(chunks.reduce((a, c) => a + c.length, 0));
    let k = 0;
    for (const c of chunks) { all.set(c, k); k += c.length; }
    // the mic normally already runs at 16 kHz; if the browser refused, resample (nearest sample is enough for speech)
    const n = Math.floor(all.length * 16000 / rate), pcm = new Int16Array(n);
    for (let i = 0; i < n; i++) pcm[i] = Math.max(-1, Math.min(1, all[Math.floor(i * rate / 16000)])) * 32767;
    this.listening = false;                                     // one sentence at a time
    this.setState('Hearing…');
    let res;
    try {
      res = await (await fetch('/api/stt', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: pcm.buffer })).json();
    } catch (_) { res = { ok: false, error: 'server' }; }
    if (!this.active) return;
    if (!res.ok && res.error === 'no_whisper') {               // Whisper isn't installed: use the browser's own recognition
      this.noWhisper = true; this.closeMic(); return this.listenBrowser();
    }
    const text = res.ok ? (res.text || '').trim() : '';
    if (!res.ok) this.setState(res.error === 'server' ? 'app.py is not answering. Is it running?' : `Speech recognition error: ${res.error}`);
    if (/[a-z0-9]/i.test(text)) { this.ui.you.textContent = text; this.heard(text); }
    else { this.listening = true; this.listenAt = performance.now(); if (res.ok) this.setState(this.revealed ? 'Listening…' : 'Listening… say “Who are you?”'); }
  }

  /* fallback: the browser's speech recognition (less accurate, needs the internet) */
  listenBrowser() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { this.setState('This browser has no speech recognition. Use Edge or Chrome.'); return; }
    if (!this.rec) {
      const rec = this.rec = new SR();
      rec.lang = 'en-US';
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (e) => {
        if (!this.listening) return;
        let interim = '', final = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) final += r[0].transcript; else interim += r[0].transcript;
        }
        if (final) this.pendingText = ((this.pendingText || '') + ' ' + final).trim();
        const shown = ((this.pendingText || '') + ' ' + interim).trim();
        if (shown) { this.ui.you.textContent = shown; this.kick = 0.25; }
        // recognition often splits one sentence into pieces: wait for a short silence, then send it whole
        clearTimeout(this.sendTimer);
        this.sendTimer = setTimeout(() => {
          const text = (this.pendingText || '').trim();
          this.pendingText = '';
          if (text && this.listening) this.heard(text);
        }, interim ? SEND_PAUSE_MS + 600 : SEND_PAUSE_MS);
      };
      // recognition stops by itself after silence: keep it going while we are listening
      rec.onend = () => { if (this.active && this.listening) setTimeout(() => { try { rec.start(); } catch (_) { /* already on */ } }, 150); };
      rec.onerror = (e) => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { this.listening = false; this.setState('Microphone blocked: allow it in the address bar, then re-enter.'); }
        else if (e.error === 'network') this.setState('Speech recognition needs an internet connection.');
      };
    }
    this.listening = true;
    try { this.rec.start(); } catch (_) { /* already running */ }
    if (!this.busy && !this.speaking && !/Someone new/.test(this.ui.state.textContent)) this.setState(this.revealed ? 'Listening…' : 'Listening… say “Who are you?”');
  }

  pause() {
    this.listening = false;
    clearTimeout(this.sendTimer);
    this.pendingText = '';
    this.utt = null;
    try { this.rec && this.rec.stop(); } catch (_) { /* not running */ }
  }

  /* ---------- one turn: what you said → Claude → spoken answer ---------- */
  async heard(text) {
    if (this.busy || !this.active) return;
    this.busy = true;
    this.pause();                                   // don't listen to ourselves while thinking and speaking
    this.ui.you.textContent = text;
    const next = this.wantsSomeoneElse(text);
    if (next) return this.handOver(next);
    this.messages.push({ role: 'user', content: text });
    this.setState('Thinking…');
    const fig = this.fig;
    let res;
    try {
      res = await (await fetch('/api/talk', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ figure: fig.id, messages: this.messages }) })).json();
    } catch (_) {
      res = { ok: false, error: 'server' };
    }
    if (!this.active || this.fig !== fig) return;  // left the world, or met someone new meanwhile
    if (!res.ok) {
      this.messages.pop();
      this.busy = false;
      this.ui.them.textContent = '';
      this.setState(ERRORS[res.error] || (res.error === 'server' ? 'app.py is not answering. Is it running?' : `Error: ${res.error}`));
      setTimeout(() => this.active && this.listen(), 2500);
      return;
    }
    this.messages.push({ role: 'assistant', content: res.text });
    if (!this.revealed && (res.text.includes(fig.zh) || res.text.includes(fig.en.split(' ').pop()) || this.messages.length >= 6)) {
      this.revealed = true;
      this.ui.name.textContent = fig.en;
    }
    this.say(res.text);
  }

  /* ---------- meeting someone new, by voice ---------- */
  // 'random' for "someone else", a figure id when one is named, or null. Only clear requests count, so that words
  // like "next" or "change" in ordinary conversation never end it.
  wantsSomeoneElse(text) {
    const t = text.toLowerCase();
    const names = { newton: /newton/, einstein: /einstein/, galileo: /galileo/, curie: /curie/, hawking: /hawking/,
      kepler: /kepler/, zhangheng: /zhang\s*heng/, sagan: /sagan/, tesla: /tesla/, davinci: /da\s*vinci|leonardo/ };
    const ask = /\b(talk|speak|chat)\s+(to|with)\b|\bmeet\b|\bbring\b|\bswitch\s+to\b|\bcan i (have|get)\b|\bi('d| would)? (like|want) (to have|to see)?/;
    for (const [id, re] of Object.entries(names)) {
      if (re.test(t) && ask.test(t) && id !== this.fig.id) return id;
    }
    if (/\b(someone|somebody) else\b|\banother (person|one|scientist|mind|guest|figure|genius|visitor)\b|\b(next|different|new) (person|scientist|mind|guest|figure|one please)\b|\b(change|switch|swap) (the )?(person|scientist|guest|figure)\b/.test(t)) return 'random';
    return null;
  }

  // the current figure says goodbye in their own voice, then someone new arrives (identity still hidden)
  handOver(next) {
    const farewells = [
      'Farewell, my friend. Someone else is waiting for you among the stars.',
      'Then I will step back into the light. Another mind would like to meet you.',
      'Of course. It was a pleasure. Let me make room for another voice.',
    ];
    this.setState('Saying goodbye…');
    this.say(farewells[Math.floor(Math.random() * farewells.length)], () => {
      this.fade = 1;                                 // the presence dims and swells back in the new colour
      this.meet(next === 'random' ? null : next);
      this.setState('Someone new is here. Ask “Who are you?”');
      setTimeout(() => this.active && this.listen(), 600);
    });
  }

  /* ---------- speaking: Kokoro voices from app.py (/api/tts), sentence by sentence ---------- */
  say(text, then) {
    if (this.noTts) return this.sayBrowser(text, then);
    const id = this.sayId = (this.sayId || 0) + 1;
    this.sayKokoro(text, then, id).catch(() => { if (id === this.sayId && this.active) this.sayBrowser(text, then); });
  }

  async sayKokoro(text, then, id) {
    const f = this.fig;
    const ctx = this.outCtx || (this.outCtx = new AudioContext());
    if (ctx.state === 'suspended') {
      ctx.resume();
      await new Promise((r) => setTimeout(r, 250));
      if (ctx.state !== 'running') throw new Error('audio blocked');   // the browser voice may still be allowed
    }
    const parts = text.match(/[^.!?…]+(?:[.!?…]+["”’)]*|$)/g)?.map((s) => s.trim()).filter(Boolean) || [text];
    // each sentence is fetched while the one before it plays, so there is no gap between them
    const fetchPart = (s) => fetch('/api/tts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: s, voice: f.tts, speed: f.speed || 1 }),
    }).then(async (r) => {
      if (!/audio/.test(r.headers.get('Content-Type') || '')) {
        const e = await r.json().catch(() => ({}));
        if (e.error === 'no_tts') this.noTts = true;
        throw new Error(e.error || 'tts');
      }
      return ctx.decodeAudioData(await r.arrayBuffer());
    });
    let next = fetchPart(parts[0]), said = '';
    for (let i = 0; i < parts.length; i++) {
      let buf;
      try { buf = await next; } catch (e) {
        if (i === 0) throw e;                                     // nothing said yet: the browser voice says it all
        if (id === this.sayId && this.active) this.sayBrowser(parts.slice(i).join(' '), then, said);
        return;
      }
      if (id !== this.sayId || !this.active) return;            // interrupted (left the world, someone new...)
      if (i + 1 < parts.length) { next = fetchPart(parts[i + 1]); next.catch(() => {}); }
      if (i === 0) { this.speaking = true; this.setState('Speaking'); this.ui.them.textContent = ''; }
      await this.playSentence(ctx, buf, parts[i], said, f.deep || 1, id);
      said = (said + ' ' + parts[i]).trim();
      if (id !== this.sayId) return;
    }
    this.speaking = false; this.busy = false; this.ui.them.textContent = text;
    if (!this.active) return;
    if (then) then(); else this.listen();
  }

  // plays one sentence; its words appear across the sentence's real length (longer words and pauses take longer)
  playSentence(ctx, buf, sentence, before, deep, id) {
    return new Promise((resolve) => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = deep;               // < 1: a little deeper and slower, an older voice
      src.connect(ctx.destination);
      this.src = src;
      const words = sentence.match(/\S+\s*/g) || [sentence];
      const weight = words.map((w) => { const c = w.trim(); return c.length + 2 + (/[,;:—-]$/.test(c) ? 4 : 0); });
      const total = weight.reduce((a, b) => a + b, 0);
      const length = Math.max(0.2, buf.duration / deep - 0.25);   // Kokoro leaves a little silence at the end
      const at = []; let acc = 0;
      for (const w of weight) { at.push((acc / total) * length); acc += w; }
      const t0 = performance.now();
      let shown = 0;
      const timer = setInterval(() => {
        if (id !== this.sayId) return;
        const el = (performance.now() - t0) / 1000;
        let n = shown;
        while (n < words.length && at[n] <= el) n++;
        if (n > shown) { shown = n; this.ui.them.textContent = (before + ' ' + words.slice(0, n).join('')).trim(); this.kick = 0.35; }
      }, 40);
      src.onended = () => { clearInterval(timer); this.src = null; resolve(); };
      src.start();
    });
  }

  stopVoice() {
    this.sayId = (this.sayId || 0) + 1;
    try { this.src && this.src.stop(); } catch (_) { /* already ended */ }
    if ('speechSynthesis' in window) speechSynthesis.cancel();
  }

  /* fallback: the browser's own voices. `before` = what was already said and shown */
  sayBrowser(text, then, before = '') {
    let timer = null;
    const done = () => {
      clearInterval(timer);
      this.speaking = false; this.busy = false; this.ui.them.textContent = (before + ' ' + text).trim();
      if (!this.active) return;
      if (then) then(); else this.listen();
    };
    if (!('speechSynthesis' in window)) { done(); return; }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US';
    const v = this.pickVoice(this.fig.voice);
    if (v) u.voice = v;
    u.rate = this.fig.rate || 1;
    u.pitch = this.fig.pitch || 1;
    this.ui.them.textContent = before;
    // Subtitles follow the voice word by word. Chrome's Google voices report no word positions, so words appear on
    // an estimated timeline (longer words take longer, commas and full stops add a pause, all scaled by the
    // figure's speaking rate). A voice that does report word boundaries takes over and is followed exactly.
    const words = text.match(/\S+\s*/g) || [text];
    let t = 0;
    const at = words.map((w) => {
      const start = t, core = w.trim();
      t += (0.065 * core.length + 0.1) / u.rate;
      if (/[,;:—-]$/.test(core)) t += 0.22 / u.rate;
      if (/[.!?]["”')]*$/.test(core)) t += 0.42 / u.rate;
      return start;
    });
    let shown = 0, exact = false;
    const showUpTo = (n) => {
      if (n <= shown) return;
      shown = n;
      this.ui.them.textContent = (before + ' ' + words.slice(0, n).join('')).trim();
      this.kick = 0.35;
    };
    u.onstart = () => {
      this.speaking = true;
      this.setState('Speaking');
      const t0 = performance.now();
      timer = setInterval(() => {
        if (exact) return;
        const el = (performance.now() - t0) / 1000;
        let n = 0;
        while (n < words.length && at[n] <= el) n++;
        showUpTo(n);
      }, 50);
    };
    u.onboundary = (e) => {
      if (e.name && e.name !== 'word') return;
      exact = true;
      const upto = e.charIndex + (e.charLength || 1);
      let n = 0, len = 0;
      while (n < words.length && len < upto) { len += words[n].length; n++; }
      showUpTo(n);
    };
    u.onend = done;
    u.onerror = done;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  }

  pickVoice(kind) {
    const all = (this.voices && this.voices.length ? this.voices : speechSynthesis.getVoices()).filter((v) => /^en[-_]/i.test(v.lang));
    if (!all.length) return null;
    // in order of preference: deep, calm voices first (Chrome's Google UK male, then Edge's natural voices, then Windows')
    const prefs = kind === 'male'
      ? [/Google UK English Male/i, /George|Ryan|Thomas/i, /Guy|Davis|Christopher|Eric|Roger|Andrew|Brian/i, /David|Mark/i, /(?<!fe)male/i]
      : [/Google UK English Female/i, /Sonia|Libby|Hazel/i, /Aria|Jenny|Emma|Ava|Michelle/i, /Zira|Susan/i, /Google US English$|female/i];
    for (const re of prefs) {
      const v = all.find((x) => re.test(x.name) && /Natural|Online|Google/i.test(x.name)) || all.find((x) => re.test(x.name));
      if (v) return v;
    }
    return all[0];
  }

  setState(s) { this.ui.state.textContent = s; }
}
