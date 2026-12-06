// Universe in Hand — the harp inside a world.
// The camera parks inside the world; ~34 bright stars float in 3D in front of it.
//   both hands pinch two stars and hold → release to stretch a string (glowing 3D tube)
//   a finger swiping across a string plays it (faster swipe = louder); a pinched hand or a fist does not,
//   so reaching for the buttons with a three-finger pinch never plays strings by accident
//   hold a fist until the ring fills, then open the hand → supernova: a 3D shock shell that plays every string it reaches
// Mouse fallback: click two stars to string them, drag across strings to play, N = supernova at the mouse.
import * as THREE from 'three';
import { rng, starTint, glowSprite, starMaterial, pointsFrom } from './stars.js?v=26';
import { shape, pinchGap } from './pose.js?v=26';

const N_STARS = 34;
const PINCH_ON = 0.25, PINCH_OFF = 0.45;   // thumb–index gap / palm length (hysteresis), as in the first harp
const HOLD_MS = 400;                       // both pinches must stay on the same two stars this long
const SNAP_PX = 60;                        // a pinch only grabs a star within this radius
const LOST_MS = 300;                       // a hand missing longer than this cancels the draft
const NOVA_MS = 1200;                      // fist charge time
const PLUCK_MS = 180;                      // per-string re-trigger guard
const SHOCK_V = 42, SHOCK_LIFE = 5;        // shock shell speed (world units/s) and lifetime (s): slow enough to hear the cascade
const MAXP = 5000;                         // particle pool
const CONN = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];

const d2 = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
// where segment p1→p2 crosses segment p3→p4; returns t along p3→p4 or null
function segX(p1, p2, p3, p4) {
  const d = (p2.x - p1.x) * (p4.y - p3.y) - (p2.y - p1.y) * (p4.x - p3.x);
  if (Math.abs(d) < 1e-6) return null;
  const u = ((p3.x - p1.x) * (p4.y - p3.y) - (p3.y - p1.y) * (p4.x - p3.x)) / d;
  const t = ((p3.x - p1.x) * (p2.y - p1.y) - (p3.y - p1.y) * (p2.x - p1.x)) / d;
  return u >= 0 && u <= 1 && t >= 0 && t <= 1 ? t : null;
}

const SHOCK_VERT = /* glsl */`
  varying vec3 vN, vV, vP;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); vP = position;
    gl_Position = projectionMatrix * mv;
  }`;
const SHOCK_FRAG = /* glsl */`
  uniform float uAge, uAlpha;
  varying vec3 vN, vV, vP;
  float h(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float n(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(h(i), h(i + vec3(1,0,0)), f.x), mix(h(i + vec3(0,1,0)), h(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(h(i + vec3(0,0,1)), h(i + vec3(1,0,1)), f.x), mix(h(i + vec3(0,1,1)), h(i + vec3(1,1,1)), f.x), f.y), f.z); }
  void main() {
    // a thin shell: only the limb glows, broken up into filaments; the middle stays see-through
    float rim = pow(1.0 - abs(dot(vN, vV)), 5.0);
    float rag = n(vP * 6.0 + uAge * 0.6) * 0.6 + n(vP * 14.0 - uAge) * 0.4;
    rag = smoothstep(0.35, 0.85, rag);
    vec3 hot = mix(vec3(1.0, 0.85, 0.65), vec3(0.55, 0.35, 1.0), clamp(uAge * 0.35, 0.0, 1.0));
    gl_FragColor = vec4(hot * rim * (0.15 + 2.2 * rag) * uAlpha, 1.0);
  }`;

// dim a world's own stars, glows and gas (k = 1 restores) so a game played inside it reads clearly
export function dimWorld(w, k) {
  if (!w) return;
  w.group.traverse((o) => {
    const m = o.material;
    if (!m) return;
    if (m.uniforms && m.uniforms.uOpacity) {
      if (m.userData.op0 === undefined) m.userData.op0 = m.uniforms.uOpacity.value;
      m.uniforms.uOpacity.value = m.userData.op0 * k;
    } else if (m.uniforms && m.uniforms.uGlow) {
      if (m.userData.g0 === undefined) m.userData.g0 = m.uniforms.uGlow.value;
      m.uniforms.uGlow.value = m.userData.g0 * (0.4 + 0.6 * k);
    } else if (o.isSprite) {
      if (m.userData.op0 === undefined) m.userData.op0 = m.opacity;
      m.opacity = m.userData.op0 * k;
    }
  });
}

export class Harp {
  constructor({ scene, camera, audio, canvas }) {
    this.scene = scene; this.camera = camera; this.audio = audio;
    this.cv = canvas; this.cx = canvas.getContext('2d');
    this.group = new THREE.Group();
    this.group.visible = false;
    scene.add(this.group);
    this.active = false;
    this.stars = []; this.scr = []; this.strings = []; this.shocks = []; this.pending = [];
    this.hands = []; this.handsAt = 0; this.fresh = false;
    this.pinchOn = {}; this.prevTips = {}; this.fist = {}; this.draft = null;
    this.mouse = { x: -1, y: -1, down: false, prev: null, sel: -1 };

    // particle pool for pluck sparks and supernova debris
    this.P = { pos: new Float32Array(MAXP * 3), col: new Float32Array(MAXP * 3), size: new Float32Array(MAXP) };
    this.pBase = new Float32Array(MAXP * 3); this.pVel = new Float32Array(MAXP * 3);
    this.pLife = new Float32Array(MAXP); this.pMax = new Float32Array(MAXP); this.pNext = 0;
    this.pMat = starMaterial();
    this.points = pointsFrom(this.P, this.pMat);
    this.points.renderOrder = 7;
    this.group.add(this.points);
    this.materials = [this.pMat];

    const size = () => { const d = devicePixelRatio; canvas.width = innerWidth * d; canvas.height = innerHeight * d; this.cx.setTransform(d, 0, 0, d, 0, 0); };
    addEventListener('resize', size);
    size();
    this.bindMouse();
  }

  /* ---------- entering / leaving ---------- */
  // where the camera parks inside a world
  viewFor(w) {
    const C = new THREE.Vector3(...w.pos), R = w.radius;
    const U = new THREE.Vector3(0, 1, 0).applyEuler(w.group.rotation).normalize();
    const X = new THREE.Vector3(1, 0, 0).applyEuler(w.group.rotation).normalize();
    const neb = !!w.group.userData.volume;
    // galaxies: above the disc near its rim, looking down across the arms to the core; nebulae: just inside the cloud
    const pos = neb ? C.clone().addScaledVector(X, R * 0.6).addScaledVector(U, R * 0.12)
                    : C.clone().addScaledVector(X, R * 0.95).addScaledVector(U, R * 0.3);
    return { pos, target: neb ? C.clone() : C.clone().addScaledVector(U, -R * 0.06) };
  }

  dimWorld(w, k) { dimWorld(w, k); }

  start(w, view) {
    this.stop();
    this.world = w; this.view = view; this.active = true; this.group.visible = true;
    this.dimWorld(w, 0.45);
    this.t0 = performance.now();
    const cam = this.camera;
    const f = view.target.clone().sub(view.pos).normalize();
    const r = new THREE.Vector3().crossVectors(f, new THREE.Vector3(0, 1, 0)).normalize();
    const u = new THREE.Vector3().crossVectors(r, f);
    this.basis = { f, r, u };
    const tanH = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2), asp = cam.aspect;
    const R = rng((w.id.charCodeAt(0) * 131 + w.id.length * 17) >>> 0);
    const picks = [];
    for (let tries = 0; picks.length < N_STARS && tries < 4000; tries++) {
      // spread over the view below the top band (title and the Undo / Clear / Leave buttons); keep stars apart on screen
      const sx = (R() * 2 - 1) * 0.8, sy = -0.62 + R() * 0.98;
      if (picks.some((p) => Math.hypot((p.sx - sx) * asp, p.sy - sy) < 0.17)) continue;
      picks.push({ sx, sy, d: 65 + R() * 75, b: Math.pow(R(), 2.2) });
    }
    for (const p of picks) {
      const pos = view.pos.clone().addScaledVector(f, p.d)
        .addScaledVector(r, p.sx * p.d * tanH * asp).addScaledVector(u, p.sy * p.d * tanH);
      const tint = starTint(R, 0.25);
      const core = glowSprite(tint, p.d * 0.024 * (1 + p.b), 4 + 4 * p.b, [[0, 1], [0.12, 0.7], [0.35, 0.12], [1, 0]]);
      const halo = glowSprite(tint, p.d * 0.075 * (0.6 + p.b), 0.32, [[0, 1], [0.25, 0.3], [1, 0]]);
      core.position.copy(pos); halo.position.copy(pos);
      core.material.opacity = halo.material.opacity = 0;
      this.group.add(core, halo);
      this.stars.push({ pos, core, halo, b: p.b, tint, delay: 200 + R() * 1300, base: core.scale.x });
    }
    this.scr = this.stars.map(() => ({ x: -1e4, y: -1e4 }));
  }

  stop() {
    this.dimWorld(this.world, 1);
    this.world = null;
    for (const s of this.stars) { this.group.remove(s.core, s.halo); s.core.material.dispose(); s.halo.material.dispose(); }
    for (const s of this.strings) this.dropString(s);
    for (const k of this.shocks) { this.group.remove(k.mesh); k.mesh.material.dispose(); }
    this.stars = []; this.strings = []; this.shocks = []; this.pending = [];
    this.pLife.fill(0); this.P.col.fill(0); this.points.geometry.attributes.color.needsUpdate = true;
    this.draft = null; this.mouse.sel = -1;
    this.active = false; this.group.visible = false;
    this.cx.clearRect(0, 0, innerWidth, innerHeight);
  }

  /* ---------- strings ---------- */
  addString(a, b) {
    if (a < 0 || b < 0 || a === b) return;
    if (this.strings.some((s) => (s.a === a && s.b === b) || (s.a === b && s.b === a))) return;
    const L = d2(this.scr[a], this.scr[b]);
    const { sound, rate } = this.audio.assign(L, innerWidth);
    const hue = 180 + (Math.log2(rate) + 1) * 60;
    const color = new THREE.Color().setHSL(((hue % 360) + 360) % 360 / 360, 1, 0.6);
    const s = { a, b, sound, rate, hue, color, amp: 0, last: 0, name: sound ? sound.name.replace(/\.(wav|mp3|aif+|flac|ogg)$/i, '') : '' };
    s.core = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(2.2), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    s.glow = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(0.5), transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
    s.core.renderOrder = s.glow.renderOrder = 6;
    this.group.add(s.glow, s.core);
    this.buildTube(s, performance.now(), true);
    this.strings.push(s);
    this.audio.play(s, 0.3);
    this.burst(this.stars[a].pos, hue, 40, 10);
    this.burst(this.stars[b].pos, hue, 40, 10);
    this.burstAlong(s, 0.5, 30);
  }
  dropString(s) {
    this.group.remove(s.core, s.glow);
    s.core.geometry.dispose(); s.glow.geometry.dispose(); s.core.material.dispose(); s.glow.material.dispose();
  }
  clear() { for (const s of this.strings) this.dropString(s); this.strings = []; this.pending = []; }

  buildTube(s, now, force) {
    if (!force && s.amp < 0.004 && s.still) return;
    const A = this.stars[s.a].pos, B = this.stars[s.b].pos;
    const AB = B.clone().sub(A), n = AB.clone().cross(this.basis.f).normalize();
    const pts = [];
    for (let i = 0; i <= 40; i++) {
      const t = i / 40, o = s.amp * Math.sin(Math.PI * t) * Math.sin(now * 0.03 * s.rate + t * 3);
      pts.push(A.clone().addScaledVector(AB, t).addScaledVector(n, o));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    s.core.geometry.dispose(); s.glow.geometry.dispose();
    s.core.geometry = new THREE.TubeGeometry(curve, 48, 0.13, 5, false);
    s.glow.geometry = new THREE.TubeGeometry(curve, 48, 0.55, 6, false);
    s.still = s.amp < 0.004;
  }

  pluck(s, t, vel) {
    const now = performance.now();
    s.last = now;
    s.amp = 0.6 + 1.4 * vel;
    this.audio.play(s, vel);
    this.burstAlong(s, t, Math.round(25 + 40 * vel));
  }

  /* ---------- particles ---------- */
  emit(p, color, speed, life, size) {
    const i = this.pNext; this.pNext = (this.pNext + 1) % MAXP;
    const P = this.P;
    P.pos[i * 3] = p.x; P.pos[i * 3 + 1] = p.y; P.pos[i * 3 + 2] = p.z;
    const v = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(speed * (0.3 + Math.random()));
    this.pVel.set([v.x, v.y, v.z], i * 3);
    this.pBase.set([color.r, color.g, color.b], i * 3);
    this.pLife[i] = this.pMax[i] = life * (0.6 + Math.random() * 0.8);
    P.size[i] = size * (0.5 + Math.random());
  }
  burst(p, hue, n, speed) {
    const c = new THREE.Color();
    for (let k = 0; k < n; k++) {
      c.setHSL((((hue + (Math.random() - 0.5) * 70) % 360) + 360) % 360 / 360, 1, 0.65).multiplyScalar(1.8);
      this.emit(p, c, speed, 1.6, 0.9);
    }
  }
  burstAlong(s, t, n) {
    const A = this.stars[s.a].pos, B = this.stars[s.b].pos;
    this.burst(A.clone().lerp(B, t), s.hue, n, 12);
  }

  /* ---------- supernova ---------- */
  supernova(screen) {
    const cam = this.camera;
    const dir = new THREE.Vector3(screen.x / innerWidth * 2 - 1, -(screen.y / innerHeight) * 2 + 1, 0.5).unproject(cam).sub(cam.position).normalize();
    const center = cam.position.clone().addScaledVector(dir, 100);
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 40), new THREE.ShaderMaterial({
      uniforms: { uAge: { value: 0 }, uAlpha: { value: 0 } }, vertexShader: SHOCK_VERT, fragmentShader: SHOCK_FRAG,
      transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }));
    mesh.position.copy(center);
    mesh.renderOrder = 8;
    this.group.add(mesh);
    const now = performance.now();
    this.shocks.push({ center, mesh, t0: now });
    const c = new THREE.Color();
    for (let k = 0; k < 260; k++) {
      c.setHSL(k % 2 ? 0.11 : 0.75, 1, 0.7).multiplyScalar(2.2);
      this.emit(center, c, 28 + Math.random() * 40, 2.6, 1.4);
    }
    // every string plays when the shell reaches its nearest point (near first, far last)
    for (const s of this.strings) {
      const A = this.stars[s.a].pos, B = this.stars[s.b].pos, AB = B.clone().sub(A);
      const t = THREE.MathUtils.clamp(center.clone().sub(A).dot(AB) / AB.lengthSq(), 0, 1);
      const d = A.clone().addScaledVector(AB, t).distanceTo(center);
      const delay = Math.max(0, (d - 2) / SHOCK_V);
      if (delay < SHOCK_LIFE) this.pending.push({ s, at: now + delay * 1000, t, vel: Math.max(0.25, 0.9 - d / 260) });
    }
  }

  /* ---------- input ---------- */
  setHands(list, now) { this.hands = list; this.handsAt = now; this.fresh = true; }

  snap(p, ex = -1) {
    let b = -1, bd = SNAP_PX;
    this.scr.forEach((q, i) => { if (i === ex) return; const d = d2(p, q); if (d < bd) { bd = d; b = i; } });
    return b;
  }

  processHands(now) {
    const hs = this.hands, pin = [], tips = {};
    const seen = new Set();
    for (const h of hs) {
      const lm = h.lm, k = h.side;
      seen.add(k);
      const r = pinchGap(h.iso);
      const p = this.pinchOn[k] ? r < PINCH_OFF : r < PINCH_ON;
      this.pinchOn[k] = p;
      h.pinch = p;
      h.pose = p ? 'pinch' : shape(h.iso);          // 3D: a sideways fist still reads as a fist
      if (p) pin.push({ x: (lm[4].x + lm[8].x) / 2, y: (lm[4].y + lm[8].y) / 2 });
      else if (h.pose !== 'fist') tips[k] = lm[8];   // any open or pointing hand plays; a fist does not
    }
    for (const k in this.pinchOn) if (!seen.has(k)) delete this.pinchOn[k];

    // two pinches on two stars, held → release to stretch a string
    if (pin.length === 2) {
      const a = this.snap(pin[0]), b = this.snap(pin[1], a);
      if (!this.draft || a !== this.draft.a || b !== this.draft.b) this.draft = { a, b, since: now };
      const d = this.draft;
      d.p = pin; d.seen = now; d.armed = a >= 0 && b >= 0 && now - d.since >= HOLD_MS;
    } else if (this.draft) {
      if (hs.length === 2) { if (this.draft.armed) this.addString(this.draft.a, this.draft.b); this.draft = null; }
      else if (now - this.draft.seen > LOST_MS) this.draft = null;   // a hand left the frame: cancel
    }

    // an open fingertip crossing a string plays it
    for (const k in tips) {
      const p = this.prevTips[k];
      if (p) this.sweep(p, tips[k], now);
    }
    this.prevTips = Object.fromEntries(Object.entries(tips).map(([k, v]) => [k, { x: v.x, y: v.y }]));

    // fist held until charged → open the hand = supernova
    for (const h of hs) {
      const f = this.fist[h.side] || (this.fist[h.side] = { since: 0, last: 0, off: 0 });
      if (h.pose === 'fist') { if (!f.since) f.since = now; f.last = now; f.off = 0; }
      const c = f.since ? Math.min(1, (f.last - f.since) / NOVA_MS) : 0;
      if (h.pose !== 'fist' && f.since) {
        f.off++;
        // released: two frames out of the fist (not a one-frame tracking flicker), any opening shape but a pinch
        if (c >= 1 && f.off >= 2 && h.pose !== 'pinch') { this.supernova(h.lm[9]); f.since = 0; }
        else if (now - f.last > 400) f.since = 0;
      }
      h.charge = h.pose === 'fist' || (f.since && f.off < 2) ? c : 0;
    }
  }

  sweep(p, q, now) {
    for (const s of this.strings) {
      const t = segX(p, q, this.scr[s.a], this.scr[s.b]);
      if (t !== null && now - s.last > PLUCK_MS) {
        const sp = Math.min(1, d2(p, q) / (0.05 * innerWidth));
        this.pluck(s, t, 0.35 + 0.55 * sp);
      }
    }
  }

  bindMouse() {
    const el = document.getElementById('scene');
    el.addEventListener('pointerdown', (e) => {
      if (!this.active) return;
      const m = this.mouse, p = { x: e.clientX, y: e.clientY };
      m.down = true; m.prev = p; m.x = p.x; m.y = p.y; m.downAt = p;
    });
    addEventListener('pointermove', (e) => {
      const m = this.mouse;
      m.x = e.clientX; m.y = e.clientY;
      if (!this.active || !m.down) return;
      const p = { x: e.clientX, y: e.clientY };
      if (m.prev) this.sweep(m.prev, p, performance.now());
      m.prev = p;
    });
    addEventListener('pointerup', (e) => {
      const m = this.mouse;
      if (!this.active || !m.down) return;
      m.down = false;
      if (m.downAt && d2(m.downAt, { x: e.clientX, y: e.clientY }) < 6) {   // a click: pick stars
        const i = this.snap({ x: e.clientX, y: e.clientY });
        if (i < 0) m.sel = -1;
        else if (m.sel < 0 || m.sel === i) m.sel = i;
        else { this.addString(m.sel, i); m.sel = -1; }
      }
    });
    addEventListener('keydown', (e) => {
      if (!this.active) return;
      const k = e.key.toLowerCase();
      if (k === 'n' && this.mouse.x >= 0) this.supernova({ x: this.mouse.x, y: this.mouse.y });
      else if (k === 'c') this.clear();
    });
  }

  /* ---------- per frame ---------- */
  update(dt, now, locked) {
    if (!this.active) return;
    const cam = this.camera, t = (now - this.t0) / 1000;
    // a slow drift of the parked camera gives the 3D stars a little parallax
    if (locked) {
      const { r, u } = this.basis;
      cam.position.copy(this.view.pos).addScaledVector(r, Math.sin(t * 0.13) * 1.6).addScaledVector(u, Math.sin(t * 0.17) * 1.0);
      cam.lookAt(this.view.target);
    }
    // stars fade in one by one, twinkle, and swell when they hold a string
    const used = new Set(this.strings.flatMap((s) => [s.a, s.b]));
    const v = new THREE.Vector3();
    this.stars.forEach((s, i) => {
      const a = THREE.MathUtils.clamp((now - this.t0 - s.delay) / 900, 0, 1);
      const tw = 0.85 + 0.15 * Math.sin(t * 2.3 + i * 1.7);
      s.core.material.opacity = a * tw;
      s.halo.material.opacity = a * (used.has(i) ? 1 : 0.7);
      s.core.scale.setScalar(s.base * (used.has(i) ? 1.35 : 1));
      v.copy(s.pos).project(cam);
      this.scr[i] = v.z < 1 ? { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight } : { x: -1e4, y: -1e4 };
    });

    if (this.fresh) { this.fresh = false; this.processHands(now); }
    if (now - this.handsAt > LOST_MS) { this.hands = []; this.prevTips = {}; }

    // strings: vibrate and flash when played
    for (const s of this.strings) {
      s.amp *= Math.exp(-dt * 2.7);
      this.buildTube(s, now, false);
      const k = Math.min(1, s.amp / 1.5);
      s.core.material.color.copy(s.color).multiplyScalar(2.2 + 5 * k);
      s.glow.material.opacity = 0.35 + 0.6 * k;
    }

    // shocks: expand, fade, and trigger the strings they reach
    for (let i = this.shocks.length - 1; i >= 0; i--) {
      const k = this.shocks[i], age = (now - k.t0) / 1000;
      if (age > SHOCK_LIFE) { this.group.remove(k.mesh); k.mesh.geometry.dispose(); k.mesh.material.dispose(); this.shocks.splice(i, 1); continue; }
      k.mesh.scale.setScalar(2 + SHOCK_V * age);
      k.mesh.material.uniforms.uAge.value = age;
      k.mesh.material.uniforms.uAlpha.value = Math.exp(-age * 0.75) * THREE.MathUtils.smoothstep(age, 0, 0.12);
    }
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const p = this.pending[i];
      if (now < p.at) continue;
      this.pending.splice(i, 1);
      if (this.strings.includes(p.s)) this.pluck(p.s, p.t, p.vel);
    }

    // particles
    const P = this.P;
    for (let i = 0; i < MAXP; i++) {
      if (this.pLife[i] <= 0) continue;
      this.pLife[i] -= dt;
      const l = Math.max(0, this.pLife[i] / this.pMax[i]), drag = Math.exp(-dt * 1.6);
      for (let c = 0; c < 3; c++) {
        P.pos[i * 3 + c] += this.pVel[i * 3 + c] * dt;
        this.pVel[i * 3 + c] *= drag;
        P.col[i * 3 + c] = this.pBase[i * 3 + c] * l * l;
      }
    }
    const g = this.points.geometry.attributes;
    g.position.needsUpdate = g.color.needsUpdate = g.size.needsUpdate = true;

    this.drawOverlay(now);
  }

  /* ---------- 2D overlay: hands, draft, charge, labels ---------- */
  drawOverlay(now) {
    const x = this.cx;
    x.clearRect(0, 0, innerWidth, innerHeight);
    x.save();
    x.lineCap = 'round';
    x.font = '11px Inter, system-ui';
    x.textAlign = 'center';

    // a fine ring marks every harp star, so the playable stars stand apart from the galaxy behind them
    const used = new Set(this.strings.flatMap((s) => [s.a, s.b]));
    this.stars.forEach((st, i) => {
      const a = Math.min(1, Math.max(0, (now - this.t0 - st.delay) / 900)), p = this.scr[i];
      if (a <= 0) return;
      const r = 9 + 4 * st.b + (used.has(i) ? 3 : 0);
      x.strokeStyle = used.has(i) ? `rgba(255, 225, 160, ${0.75 * a})` : `rgba(210, 235, 255, ${0.4 * a})`;
      x.lineWidth = 1;
      x.beginPath(); x.arc(p.x, p.y, r, 0, 7); x.stroke();
    });

    // string labels
    for (const s of this.strings) {
      const A = this.scr[s.a], B = this.scr[s.b], L = Math.max(1, d2(A, B));
      const nx = -(B.y - A.y) / L, ny = (B.x - A.x) / L;
      x.fillStyle = `hsla(${s.hue}, 100%, 78%, .55)`;
      x.fillText(s.name.slice(0, 26), (A.x + B.x) / 2 + nx * 16, (A.y + B.y) / 2 + ny * 16);
    }
    // mouse selection
    if (this.mouse.sel >= 0) {
      const p = this.scr[this.mouse.sel];
      x.strokeStyle = 'rgba(255, 233, 160, .9)'; x.lineWidth = 2;
      x.beginPath(); x.arc(p.x, p.y, 16, 0, 7); x.stroke();
      if (this.mouse.x >= 0) { x.setLineDash([4, 6]); x.beginPath(); x.moveTo(p.x, p.y); x.lineTo(this.mouse.x, this.mouse.y); x.stroke(); x.setLineDash([]); }
    }

    // hands: a thin skeleton, a ring on each pinch, a charge ring on a fist
    for (const h of this.hands) {
      const lm = h.lm;
      x.strokeStyle = 'rgba(140, 230, 255, .35)'; x.lineWidth = 1.5;
      x.beginPath();
      for (const [a, b] of CONN) { x.moveTo(lm[a].x, lm[a].y); x.lineTo(lm[b].x, lm[b].y); }
      x.stroke();
      x.fillStyle = 'rgba(220, 245, 255, .7)';
      for (const q of lm) { x.beginPath(); x.arc(q.x, q.y, 2, 0, 7); x.fill(); }
      if (h.pinch) {
        const p = { x: (lm[4].x + lm[8].x) / 2, y: (lm[4].y + lm[8].y) / 2 };
        x.strokeStyle = 'rgba(255, 190, 110, .9)'; x.lineWidth = 2;
        x.beginPath(); x.arc(p.x, p.y, 11, 0, 7); x.stroke();
      }
      if (h.charge > 0) this.drawCharge(lm[9], h.charge, now);
    }

    // draft string: snap rings, dashed link, hold-progress rings, armed line
    const d = this.draft;
    if (d && d.p && now - d.seen < 120) {
      const [p, q] = d.p;
      x.setLineDash([12, 9]); x.strokeStyle = 'rgba(255, 255, 255, .8)'; x.lineWidth = 2;
      x.beginPath(); x.moveTo(p.x, p.y); x.lineTo(q.x, q.y); x.stroke();
      x.setLineDash([2, 6]); x.strokeStyle = 'rgba(255, 255, 255, .25)'; x.lineWidth = 1;
      for (const s of [p, q]) { x.beginPath(); x.arc(s.x, s.y, SNAP_PX, 0, 7); x.stroke(); }
      x.setLineDash([]);
      if (d.a >= 0 && d.b >= 0) {
        const A = this.scr[d.a], B = this.scr[d.b], k = Math.min(1, (now - d.since) / HOLD_MS);
        if (d.armed) { x.strokeStyle = 'rgba(255, 233, 160, .9)'; x.lineWidth = 3; x.beginPath(); x.moveTo(A.x, A.y); x.lineTo(B.x, B.y); x.stroke(); }
        for (const s of [A, B]) {
          x.strokeStyle = 'rgba(255, 233, 160, .3)'; x.lineWidth = 2; x.beginPath(); x.arc(s.x, s.y, 16, 0, 7); x.stroke();
          x.strokeStyle = '#ffe9a0'; x.lineWidth = 3; x.beginPath(); x.arc(s.x, s.y, 16, -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2); x.stroke();
        }
      }
    }
    x.restore();
  }

  drawCharge(P, c, now) {
    const x = this.cx;
    const r = 10 + 30 * c, g = x.createRadialGradient(P.x, P.y, 0, P.x, P.y, r * 2);
    g.addColorStop(0, `rgba(255, 240, 210, ${0.25 + 0.6 * c})`); g.addColorStop(0.35, `rgba(255, 140, 60, ${0.35 * c})`); g.addColorStop(1, 'rgba(255, 80, 40, 0)');
    x.globalCompositeOperation = 'lighter';
    x.fillStyle = g; x.beginPath(); x.arc(P.x, P.y, r * 2, 0, 7); x.fill();
    x.globalCompositeOperation = 'source-over';
    x.strokeStyle = c >= 1 ? `rgba(255, 255, 255, ${0.6 + 0.4 * Math.sin(now * 0.02)})` : 'rgba(255, 190, 120, .75)';
    x.lineWidth = 3;
    x.beginPath(); x.arc(P.x, P.y, 24, -Math.PI / 2, -Math.PI / 2 + c * Math.PI * 2); x.stroke();
    if (c >= 1) { x.fillStyle = 'rgba(255, 240, 220, .9)'; x.fillText('OPEN YOUR HAND', P.x, P.y + 46); }
  }
}
