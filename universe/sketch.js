// Universe in Hand — Lyra Bar: a light sequencer drawn in the air.
// A wide, see-through canvas floats in front of the camera with the galaxy behind it. A bright scan line sweeps
// left → right once every LOOP_S seconds: x = time (STEPS beats per sweep), height = pitch (pentatonic, low at the
// bottom, high at the top).
//   pinch thumb + index and move          → draw a glowing stroke; open the fingers to finish it
//                                           (a few frames of lost pinch do not cut the stroke)
//   the scan line plays every stroke it crosses, in the stroke's instrument
//   open palm held still 1 s              → instrument wheel appears; rest on a slice for 1 s (or pinch) to choose,
//                                           fist to close
// Mouse fallback: drag to draw, keys 1–6 choose the instrument, C clears.
import * as THREE from 'three';
import { glowSprite } from './stars.js?v=26';
import { dimWorld } from './harp.js?v=26';
import { shape, pinchGap, triGap, TRI_ON } from './pose.js?v=26';

export const INSTRUMENTS = [
  { id: 'bell', name: 'Bell', color: [0.45, 0.9, 1.0] },
  { id: 'marimba', name: 'Marimba', color: [1.0, 0.76, 0.32] },
  { id: 'harp', name: 'Harp', color: [1.0, 0.48, 0.8] },
  { id: 'strings', name: 'Strings', color: [0.68, 0.5, 1.0] },
  { id: 'bass', name: 'Bass', color: [1.0, 0.3, 0.32] },
  { id: 'saw', name: 'Saw', color: [0.5, 1.0, 0.55] },
];
const LOOP_S = 8, STEPS = 32;                 // one sweep, and its beats
const PENTA = [0, 2, 4, 7, 9], NOTES = 16, BASE = 130.81;   // C3 pentatonic, three octaves + top C
const NAMES = ['C', 'D', 'E', 'G', 'A'];
// where the canvas sits on screen (normalised device coords): the whole screen, with a thin margin;
// the title, buttons, instrument label and hint float on top of it
const NDC = { x0: -0.97, x1: 0.97, y0: -0.95, y1: 0.95 };
const DEPTH = 100;                           // canvas distance in front of the camera (world units)
const PINCH_ON = 0.22, PINCH_OFF = 0.5;    // strict to start (fingers must touch), generous to keep drawing
const PEN_CONFIRM = 3;        // frames the pinch must hold before a stroke starts (no accidental starts)
const WHEEL_HOLD_MS = 1000, WHEEL_PICK_MS = 1000, WHEEL_COOLDOWN_MS = 1500, LOST_MS = 300, MAX_STROKES = 40;
const PEN_GRACE = 4;          // frames the pinch may drop out before the stroke ends
const HAND_GONE_MS = 300;     // the hand may vanish from the camera this long without ending the stroke
const PEN_SMOOTH = 0.5;       // pen-tip smoothing (0 = frozen, 1 = raw)
const TOUCH = 0.3;            // ink flows only while thumb and index really touch (gap / palm length below this)
const TAIL_MS = 100;          // on release, drop the last bit of the stroke (the fingers parting drags the pen tip)
const CONN = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];

const freqOf = (k) => BASE * Math.pow(2, (12 * Math.floor(k / 5) + PENTA[k % 5]) / 12);
const nameOf = (k) => NAMES[k % 5] + (3 + Math.floor(k / 5));
const css = (c, a = 1) => `rgba(${Math.round(c[0] * 255)}, ${Math.round(c[1] * 255)}, ${Math.round(c[2] * 255)}, ${a})`;
const d2 = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);

const SCAN_VERT = /* glsl */`varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const SCAN_FRAG = /* glsl */`
  uniform float uX, uW, uH;
  varying vec2 vP;
  void main() {
    float behind = mod(uX - vP.x + uW, uW);                   // distance behind the scan line (wraps at the edges)
    float head = exp(-behind * behind / (uW * uW) * 90000.0) + 0.25 * exp(-behind * behind / (uW * uW) * 2500.0);
    float trail = 0.13 * exp(-behind / uW * 9.0);
    float v = abs(vP.y) / (uH * 0.5);
    float fade = 1.0 - smoothstep(0.85, 1.0, v);
    gl_FragColor = vec4(vec3(1.0, 0.9, 0.7) * (head * 1.6 + trail) * fade, 1.0);
  }`;

export class Sketch {
  constructor({ scene, camera, audio, canvas }) {
    this.scene = scene; this.camera = camera; this.audio = audio;
    this.cv = canvas; this.cx = canvas.getContext('2d');
    this.group = new THREE.Group();
    this.group.visible = false;
    scene.add(this.group);
    this.materials = [];
    this.active = false;
    this.inst = 0;
    this.strokes = []; this.drawing = null;
    this.hands = []; this.handsAt = 0; this.fresh = false; this.pinchOn = {};
    this.pen = {};          // per hand: { on, off (frames out of pose), p (smoothed tip) }
    this.wheelAt = 0;       // when the wheel last closed (cooldown)
    this.wheel = null; this.palm = null; this.waitRelease = false;
    this.flashes = [];
    this.mouse = { down: false };
    this.ray = new THREE.Raycaster();
    this.maxHands = 1;      // drawing needs one hand; looking for only one keeps a face from being taken for a second
    // the part of the camera image that maps to the whole screen: higher than the default, so writing near the
    // bottom of the screen never needs the hand at the very bottom of the camera view (where it drops out)
    this.camArea = { x0: 0.15, x1: 0.85, y0: 0.08, y1: 0.72 };
    this.tip = `Pinch thumb and index finger to draw · The scan line plays every stroke it crosses, left to right · Higher = higher note ·
      Hold an open palm still for 1 s to open the instruments, rest on one for 1 s to choose it<br>
      <span>To press a button, pinch thumb, index and middle finger together and hold it on the button (Clear 1 s, Leave 3 s) · Mouse: drag to draw · keys 1–6 = instrument</span>`;
    this.bindMouse();
  }

  /* ---------- entering / leaving ---------- */
  viewFor(w) {
    const C = new THREE.Vector3(...w.pos), R = w.radius;
    const U = new THREE.Vector3(0, 1, 0).applyEuler(w.group.rotation).normalize();
    const X = new THREE.Vector3(1, 0, 0).applyEuler(w.group.rotation).normalize();
    // looking down on the galaxy from a little way off: it is the backdrop behind the canvas
    return { pos: C.clone().addScaledVector(U.clone().addScaledVector(X, 0.35).normalize(), R * 1.7), target: C.clone() };
  }

  start(w, view) {
    this.stop();
    this.world = w; this.view = view; this.active = true; this.group.visible = true;
    dimWorld(w, 0.15);
    const cam = this.camera;
    cam.position.copy(view.pos); cam.lookAt(view.target); cam.updateMatrixWorld(true);
    const tanH = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2), asp = cam.aspect;
    // the canvas: a camera-facing frame at DEPTH, local x right / y up, sized to the NDC box above
    const W = this.W = (NDC.x1 - NDC.x0) * DEPTH * tanH * asp, H = this.H = (NDC.y1 - NDC.y0) * DEPTH * tanH;
    const cx = (NDC.x0 + NDC.x1) / 2 * DEPTH * tanH * asp, cy = (NDC.y0 + NDC.y1) / 2 * DEPTH * tanH;
    const frame = this.frame = new THREE.Group();
    frame.quaternion.copy(cam.quaternion);
    frame.position.copy(cam.position).add(new THREE.Vector3(cx, cy, -DEPTH).applyQuaternion(cam.quaternion));
    this.group.add(frame);
    frame.updateMatrixWorld(true);
    this.plane = new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 0, 1).applyQuaternion(cam.quaternion), frame.position);

    // a faint dark wash so strokes read against the galaxy
    // darkest in the middle, where the galaxy's bright core sits behind the canvas
    const wash = new THREE.Mesh(new THREE.PlaneGeometry(W * 1.04, H * 1.08), new THREE.ShaderMaterial({
      uniforms: { uW: { value: W * 1.04 }, uH: { value: H * 1.08 } },
      vertexShader: SCAN_VERT,
      fragmentShader: `uniform float uW, uH; varying vec2 vP;
        void main() { vec2 q = vP / vec2(uW, uH) * 2.0; float c = exp(-dot(q * vec2(1.1, 1.4), q * vec2(1.1, 1.4)) * 1.6);
          float edge = 1.0 - smoothstep(0.9, 1.0, max(abs(q.x), abs(q.y)));
          gl_FragColor = vec4(0.0, 0.0, 0.0, (0.35 + 0.5 * c) * edge); }`,
      transparent: true, depthWrite: false,
    }));
    wash.position.z = -0.05;
    frame.add(wash);
    // pitch lines (octaves brighter) and a tick every four beats along the bottom
    const lw = H * 0.0016;
    for (let k = 0; k < NOTES; k++) {
      const oct = k % 5 === 0;
      const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.75, 0.85, 1), transparent: true, opacity: oct ? 0.26 : 0.08, blending: THREE.AdditiveBlending, depthWrite: false });
      const line = new THREE.Mesh(new THREE.PlaneGeometry(W, lw * (oct ? 1.6 : 1)), m);
      line.position.y = this.yOf(k);
      frame.add(line);
    }
    for (let i = 0; i <= STEPS; i += 4) {
      const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.75, 0.85, 1), transparent: true, opacity: i % 16 === 0 ? 0.3 : 0.14, blending: THREE.AdditiveBlending, depthWrite: false });
      const t = new THREE.Mesh(new THREE.PlaneGeometry(lw * 1.2, H * 0.03), m);
      t.position.set(-W / 2 + W * i / STEPS, -H / 2 - H * 0.03, 0);
      frame.add(t);
    }
    // the scan line and its trail
    this.scan = new THREE.Mesh(new THREE.PlaneGeometry(W, H * 1.04), new THREE.ShaderMaterial({
      uniforms: { uX: { value: -W / 2 }, uW: { value: W }, uH: { value: H * 1.04 } }, vertexShader: SCAN_VERT, fragmentShader: SCAN_FRAG,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    this.scan.position.z = 0.02;
    frame.add(this.scan);

    // a pool of flash sprites that pop where notes play
    this.flashes = [];
    for (let i = 0; i < 48; i++) {
      const s = glowSprite([1, 1, 1], 1, 1.6, [[0, 1], [0.2, 0.5], [1, 0]]);
      s.material.opacity = 0; s.visible = false;
      frame.add(s);
      this.flashes.push({ s, life: 0 });
    }
    this.flashNext = 0;
    this.t0 = performance.now(); this.lastStep = -1;
  }

  stop() {
    if (this.world) dimWorld(this.world, 1);
    this.world = null;
    if (this.frame) {
      this.frame.traverse((o) => { o.geometry && o.geometry.dispose(); o.material && o.material.dispose(); });
      this.group.remove(this.frame);
    }
    this.frame = null; this.strokes = []; this.drawing = null; this.wheel = null;
    this.active = false; this.group.visible = false;
    this.cx.clearRect(0, 0, innerWidth, innerHeight);
  }

  clear() {
    for (const s of this.strokes) this.dropStroke(s);
    this.strokes = []; this.drawing = null;
  }

  /* ---------- geometry ---------- */
  yOf(k) { return -this.H / 2 + this.H * k / (NOTES - 1); }
  noteOf(y) { return Math.max(0, Math.min(NOTES - 1, Math.round((y + this.H / 2) / this.H * (NOTES - 1)))); }
  stepOf(x) { return Math.max(0, Math.min(STEPS - 1, Math.floor((x + this.W / 2) / this.W * STEPS))); }

  // screen point → point on the canvas in the frame's local coordinates (null if outside it)
  toCanvas(p) {
    this.ray.setFromCamera(new THREE.Vector2(p.x / innerWidth * 2 - 1, -(p.y / innerHeight) * 2 + 1), this.camera);
    const hit = new THREE.Vector3();
    if (!this.ray.ray.intersectPlane(this.plane, hit)) return null;
    const l = this.frame.worldToLocal(hit);
    return Math.abs(l.x) <= this.W * 0.51 && Math.abs(l.y) <= this.H * 0.53 ? { x: l.x, y: l.y } : null;
  }
  // canvas local point → screen px
  toScreen(x, y) {
    const v = new THREE.Vector3(x, y, 0).applyMatrix4(this.frame.matrixWorld).project(this.camera);
    return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight };
  }

  /* ---------- strokes ---------- */
  begin() {
    if (this.strokes.length >= MAX_STROKES) this.dropStroke(this.strokes.shift());
    const ins = INSTRUMENTS[this.inst], col = new THREE.Color(...ins.color);
    const s = { inst: this.inst, pts: [], steps: new Map(), col, pulse: 0 };
    s.core = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: col.clone().multiplyScalar(2.4), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    s.glow = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: col.clone().multiplyScalar(0.55), transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }));
    this.frame.add(s.glow, s.core);
    this.strokes.push(s);
    this.drawing = s;
    return s;
  }
  addPoint(s, l, rebuild = false) {
    const last = s.pts[s.pts.length - 1];
    if (!rebuild && last && Math.hypot(l.x - last.x, l.y - last.y) < this.H * 0.008) return;
    // note map: sample densely between points so a fast stroke still covers every beat it passes
    const from = last || l, n = last ? Math.ceil(Math.hypot(l.x - last.x, l.y - last.y) / (this.H * 0.005)) : 1;
    for (let i = 1; i <= n; i++) {
      const x = from.x + (l.x - from.x) * i / n, y = from.y + (l.y - from.y) * i / n;
      const step = this.stepOf(x), k = this.noteOf(y);
      if (!s.steps.has(step)) s.steps.set(step, new Map());
      if (!s.steps.get(step).has(k)) s.steps.get(step).set(k, { x, y });
    }
    s.pts.push({ x: l.x, y: l.y, t: l.t ?? performance.now() });
    if (!rebuild && (s.pts.length % 2 === 0 || s.pts.length < 4)) this.buildTube(s);
  }
  finish(trim = true) {
    const s = this.drawing;
    this.drawing = null;
    if (!s) return;
    // cut the release flick: the last TAIL_MS of ink, then rebuild the note map from what is left
    if (trim && s.pts.length > 4) {
      const end = s.pts[s.pts.length - 1].t;
      while (s.pts.length > 3 && end - s.pts[s.pts.length - 1].t < TAIL_MS) s.pts.pop();
      const pts = s.pts; s.pts = []; s.steps = new Map();
      for (const p of pts) this.addPoint(s, p, true);
    }
    if (s.pts.length < 3) { this.strokes.splice(this.strokes.indexOf(s), 1); this.dropStroke(s); return; }
    this.buildTube(s);
  }
  buildTube(s) {
    if (s.pts.length < 2) return;
    const curve = new THREE.CatmullRomCurve3(s.pts.map((p) => new THREE.Vector3(p.x, p.y, 0.1)));
    const seg = Math.min(400, s.pts.length * 4);
    s.core.geometry.dispose(); s.glow.geometry.dispose();
    s.core.geometry = new THREE.TubeGeometry(curve, seg, this.H * 0.0045, 6, false);
    s.glow.geometry = new THREE.TubeGeometry(curve, seg, this.H * 0.016, 8, false);
  }
  dropStroke(s) {
    this.frame && this.frame.remove(s.core, s.glow);
    s.core.geometry.dispose(); s.glow.geometry.dispose(); s.core.material.dispose(); s.glow.material.dispose();
  }

  flash(p, col) {
    const f = this.flashes[this.flashNext]; this.flashNext = (this.flashNext + 1) % this.flashes.length;
    f.s.position.set(p.x, p.y, 0.3);
    f.s.material.color.copy(col).multiplyScalar(2.5);
    f.s.visible = true; f.life = 1;
  }

  /* ---------- input ---------- */
  setHands(list, now) { this.hands = list; this.handsAt = now; this.fresh = true; }

  processHands(now) {
    const seen = new Set();
    for (const h of this.hands) {
      // with one hand there is one pen: its state never depends on which detection slot the hand came back in
      if (this.maxHands === 1) h.side = 'one';
      seen.add(h.side);
      const wasPinch = this.pinchOn[h.side];
      const tri = triGap(h.iso) < TRI_ON;                         // three fingers = pressing a button: never draws
      const pinch = !tri && (wasPinch ? pinchGap(h.iso) < PINCH_OFF : pinchGap(h.iso) < PINCH_ON);
      this.pinchOn[h.side] = pinch;
      // the pen is the pinch; it survives a few frames of lost pinch, so one missed frame does not cut the stroke
      const pen = this.pen[h.side] || (this.pen[h.side] = { on: false, off: 0, hold: 0, p: null });
      pen.at = now;
      if (pinch) { pen.hold++; pen.off = 0; if (pen.hold >= PEN_CONFIRM) pen.on = true; }
      else { pen.hold = 0; if (pen.on && (tri || ++pen.off > PEN_GRACE)) pen.on = false; }
      const tip = { x: (h.lm[4].x + h.lm[8].x) / 2, y: (h.lm[4].y + h.lm[8].y) / 2 };
      pen.p = pen.p ? { x: pen.p.x + (tip.x - pen.p.x) * PEN_SMOOTH, y: pen.p.y + (tip.y - pen.p.y) * PEN_SMOOTH } : { x: tip.x, y: tip.y };
      h.touch = !tri && pinchGap(h.iso) < TOUCH;    // fingers actually together right now
      h.pose = tri ? 'tri' : pen.on ? 'pen' : shape(h.iso);
      h.at = h.pose === 'pen' ? pen.p : h.lm[9];
    }
    // a hand missing from this frame keeps its pinch and pen state for a moment (detection drops out briefly)
    for (const k in this.pen) if (!seen.has(k) && now - this.pen[k].at > HAND_GONE_MS) { delete this.pen[k]; delete this.pinchOn[k]; }

    // instrument wheel: rest on a slice for WHEEL_PICK_MS (or pinch) to choose; a fist closes it
    if (this.wheel) {
      const h = this.hands[0], w = this.wheel;
      if (!h || h.pose === 'fist') { this.closeWheel(now); return; }
      const dx = h.at.x - w.x, dy = h.at.y - w.y, dist = Math.hypot(dx, dy);
      const i = dist > 38 && dist < 220 ? Math.round(((Math.atan2(dy, dx) + Math.PI / 2 + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2 / 6)) % 6 : -1;
      if (i >= 0) w.sel = i;
      if (i < 0) w.hover = null;
      else if (!w.hover || w.hover.i !== i) w.hover = { i, since: now };
      if ((w.hover && now - w.hover.since > WHEEL_PICK_MS) || (h.pose === 'pen' && i >= 0)) {
        this.inst = w.sel;
        this.closeWheel(now);
        if (h.pose === 'pen') this.waitRelease = true;   // the choosing pinch must not start a stroke
      }
      return;
    }

    // drawing with the first pinching hand
    if (!this.hands.some((h) => h.pose === 'pen')) this.waitRelease = false;
    const pen = this.waitRelease ? null : this.hands.find((h) => h.pose === 'pen' && (!this.drawSide || h.side === this.drawSide));
    if (pen) {
      const l = pen.touch ? this.toCanvas(pen.at) : null;
      if (l) {                                       // fingers parting or off the canvas: the stroke pauses (no ink)
        if (!this.drawing) { this.begin(); this.drawSide = pen.side; }
        this.addPoint(this.drawing, l);
      }
    } else if (this.drawing) {
      // the drawing hand just vanished for a frame or two: keep the stroke open (no ink) until it returns
      const p = this.pen[this.drawSide];
      const missing = p && p.on && !seen.has(this.drawSide) && now - p.at <= HAND_GONE_MS;
      if (!missing) { this.finish(); this.drawSide = null; }
    }

    // an open palm held still opens the wheel (not right after it closed)
    const palm = this.hands.find((h) => h.pose === 'open');
    if (palm && !this.drawing && now - this.wheelAt > WHEEL_COOLDOWN_MS) {
      if (!this.palm || d2(this.palm.p, palm.at) > 26) this.palm = { p: { ...palm.at }, since: now };
      if (now - this.palm.since > WHEEL_HOLD_MS) {
        this.wheel = { x: Math.min(innerWidth - 170, Math.max(170, palm.at.x)), y: Math.min(innerHeight - 170, Math.max(170, palm.at.y)), sel: this.inst, hover: null };
        this.palm = null;
      }
    } else this.palm = null;
  }

  closeWheel(now) { this.wheel = null; this.wheelAt = now; this.palm = null; }

  bindMouse() {
    const el = document.getElementById('scene');
    el.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      const l = this.toCanvas({ x: e.clientX, y: e.clientY });
      if (!l) return;
      this.mouse.down = true;
      this.begin(); this.addPoint(this.drawing, l);
    });
    addEventListener('pointermove', (e) => {
      if (!this.active || !this.mouse.down || !this.drawing) return;
      const l = this.toCanvas({ x: e.clientX, y: e.clientY });
      if (l) this.addPoint(this.drawing, l);
    });
    addEventListener('pointerup', () => { if (this.active && this.mouse.down) { this.mouse.down = false; this.finish(false); } });
    addEventListener('keydown', (e) => {
      if (!this.active) return;
      const n = parseInt(e.key, 10);
      if (n >= 1 && n <= INSTRUMENTS.length) this.inst = n - 1;
      else if (e.key.toLowerCase() === 'c') this.clear();
    });
  }

  /* ---------- per frame ---------- */
  update(dt, now) {
    if (!this.active || !this.frame) return;
    if (this.fresh) { this.fresh = false; this.processHands(now); }
    if (now - this.handsAt > LOST_MS) {
      this.hands = []; this.wheel = null; this.palm = null;
      if (this.drawing && !this.mouse.down) { this.finish(); this.drawSide = null; }
    }

    // the scan line: one sweep per LOOP_S; each new beat plays what lies under it
    const phase = (((now - this.t0) / 1000) / LOOP_S) % 1;
    this.scan.material.uniforms.uX.value = -this.W / 2 + phase * this.W;
    const step = Math.floor(phase * STEPS);
    if (step !== this.lastStep) {
      this.lastStep = step;
      for (const s of this.strokes) {
        const hits = s.steps.get(step);
        if (!hits) continue;
        // at most two notes per stroke per beat (lowest and highest), so steep strokes stay musical
        const ks = [...hits.keys()].sort((a, b) => a - b), pick = ks.length > 1 ? [ks[0], ks[ks.length - 1]] : ks;
        for (const k of pick) {
          this.audio.synth(INSTRUMENTS[s.inst].id, freqOf(k), 0.6 / Math.sqrt(pick.length));
          this.flash(hits.get(k), s.col);
        }
        s.pulse = 1;
      }
    }
    for (const s of this.strokes) {
      s.pulse *= Math.exp(-dt * 5);
      s.core.material.color.copy(s.col).multiplyScalar(2.4 + 3.5 * s.pulse);
      s.glow.material.opacity = 0.55 + 0.4 * s.pulse;
    }
    for (const f of this.flashes) {
      if (f.life <= 0) continue;
      f.life -= dt * 1.8;
      f.s.material.opacity = Math.max(0, f.life);
      f.s.scale.setScalar(this.H * (0.03 + 0.07 * (1 - f.life)));
      if (f.life <= 0) f.s.visible = false;
    }
    this.drawOverlay(now);
  }

  /* ---------- 2D overlay: note names, hands, wheel, current instrument ---------- */
  drawOverlay(now) {
    const x = this.cx;
    x.clearRect(0, 0, innerWidth, innerHeight);
    x.save();
    x.lineCap = 'round';
    const ins = INSTRUMENTS[this.inst];

    // note names just inside the right edge of the canvas
    x.textAlign = 'right';
    for (let k = 0; k < NOTES; k++) {
      const p = this.toScreen(this.W / 2, this.yOf(k)), oct = k % 5 === 0;
      x.font = `${oct ? 500 : 400} ${oct ? 11 : 9}px Inter, system-ui`;
      x.fillStyle = oct ? 'rgba(233, 238, 247, .6)' : 'rgba(233, 238, 247, .28)';
      x.fillText(nameOf(k), p.x - 6, p.y - 4);
    }
    x.textAlign = 'left';

    // the current instrument, at the left, clear of the canvas
    x.font = '11px Inter, system-ui';
    x.fillStyle = 'rgba(233, 238, 247, .45)';
    x.fillText('INSTRUMENT', 40, innerHeight * 0.5 - 14);
    x.font = '300 22px Inter, system-ui';
    x.fillStyle = css(ins.color, 0.95);
    x.fillText(ins.name.toUpperCase(), 40, innerHeight * 0.5 + 14);
    x.fillStyle = css(ins.color, 0.9);
    x.fillRect(40, innerHeight * 0.5 + 26, 34, 2);
    x.textAlign = 'center';

    for (const h of this.hands) {
      const lm = h.lm;
      x.strokeStyle = 'rgba(140, 230, 255, .3)'; x.lineWidth = 1.4;
      x.beginPath();
      for (const [a, b] of CONN) { x.moveTo(lm[a].x, lm[a].y); x.lineTo(lm[b].x, lm[b].y); }
      x.stroke();
      if (h.pose === 'pen') {                         // the pen tip, in the current instrument's colour
        x.strokeStyle = css(ins.color, 0.95); x.lineWidth = 2;
        x.beginPath(); x.arc(h.at.x, h.at.y, 9, 0, 7); x.stroke();
        x.fillStyle = css(ins.color, 0.95); x.beginPath(); x.arc(h.at.x, h.at.y, 3, 0, 7); x.fill();
      }
    }
    // palm held still: show the wheel charging
    if (this.palm && !this.wheel) {
      const k = Math.min(1, (now - this.palm.since) / WHEEL_HOLD_MS);
      if (k > 0.15) {
        x.strokeStyle = 'rgba(255, 217, 160, .85)'; x.lineWidth = 2.5;
        x.beginPath(); x.arc(this.palm.p.x, this.palm.p.y, 26, -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2); x.stroke();
      }
    }
    if (this.wheel) this.drawWheel();
    x.restore();
  }

  drawWheel() {
    const x = this.cx, w = this.wheel, R0 = 46, R1 = 140, n = INSTRUMENTS.length;
    x.save();
    x.fillStyle = 'rgba(8, 10, 18, .72)';
    x.beginPath(); x.arc(w.x, w.y, R1 + 8, 0, 7); x.fill();
    INSTRUMENTS.forEach((ins, i) => {
      const a0 = -Math.PI / 2 + (i - 0.5) * Math.PI * 2 / n, a1 = a0 + Math.PI * 2 / n, sel = i === w.sel;
      x.beginPath(); x.arc(w.x, w.y, R1, a0 + 0.02, a1 - 0.02); x.arc(w.x, w.y, R0, a1 - 0.02, a0 + 0.02, true); x.closePath();
      x.fillStyle = sel ? css(ins.color, 0.38) : 'rgba(255, 255, 255, .05)';
      x.fill();
      x.strokeStyle = sel ? css(ins.color, 0.95) : 'rgba(255, 255, 255, .12)'; x.lineWidth = sel ? 2 : 1; x.stroke();
      const am = (a0 + a1) / 2, tx = w.x + Math.cos(am) * (R0 + R1) / 2, ty = w.y + Math.sin(am) * (R0 + R1) / 2;
      x.fillStyle = css(ins.color, sel ? 1 : 0.8);
      x.beginPath(); x.arc(tx, ty - 10, 5, 0, 7); x.fill();
      x.font = `${sel ? 500 : 400} 11px Inter, system-ui`;
      x.fillStyle = sel ? '#fff' : 'rgba(233, 238, 247, .7)';
      x.fillText(ins.name.toUpperCase(), tx, ty + 10);
      if (w.hover && w.hover.i === i) {             // resting here: an arc fills along the slice's outer edge
        const k = Math.min(1, (performance.now() - w.hover.since) / WHEEL_PICK_MS);
        x.strokeStyle = css(ins.color, 1); x.lineWidth = 5;
        x.beginPath(); x.arc(w.x, w.y, R1 + 3, a0 + 0.04, a0 + 0.04 + (a1 - a0 - 0.08) * k); x.stroke();
      }
    });
    x.font = '10px Inter, system-ui'; x.fillStyle = 'rgba(233, 238, 247, .6)';
    x.fillText('HOLD 1 S', w.x, w.y - 2); x.fillText('TO CHOOSE', w.x, w.y + 11);
    x.restore();
  }
}
