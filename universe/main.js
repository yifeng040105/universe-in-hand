// Universe in Hand — scene, navigation, post-processing, labels.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { AfterimagePass } from 'three/addons/postprocessing/AfterimagePass.js';
import { makeStarfield, makeSky, makeDust } from './stars.js?v=26';
import { makeGalaxy } from './galaxy.js?v=26';
import { makeNebula } from './nebula.js?v=26';
import { Navigator } from './flight.js?v=26';
import { initHands } from './hands.js?v=26';
import { Harp } from './harp.js?v=26';
import { Sketch } from './sketch.js?v=26';
import { Talk } from './talk.js?v=26';
import { HarpAudio } from './audio.js?v=26';
import { VJ } from './vj.js?v=26';

/* ---------------- the worlds of the universe ---------------- */
export const WORLDS = [
  { id: 'aurelia', name: 'Aurelia', kind: 'Grand-design spiral', line: 'Two golden arms wound around an ancient core.',
    pos: [0, 0, 0], tilt: [0.45, 0, 0.2], radius: 240,
    make: () => makeGalaxy({ type: 'spiral', seed: 11, radius: 240, count: 320000, arms: 2, pitch: 0.30 }) },
  { id: 'thessa', name: 'Thessa Veil', kind: 'Emission nebula', line: 'A stellar nursery glowing in hydrogen red and oxygen teal.',
    pos: [-1500, 380, -1100], tilt: [0.2, 0.6, 0.1], radius: 300,
    make: () => makeNebula({ seed: 3, radius: 300, colA: [0.85, 0.08, 0.16], colB: [0.08, 0.62, 0.72], colC: [0.9, 0.85, 0.7],
      density: 6, glow: 1.2, stars: 1400 }) },
  { id: 'kharon', name: 'Kharon', kind: 'Giant elliptical', line: 'A quiet swarm of old amber suns. Someone from history waits here to talk with you.', game: 'talk',
    pos: [1700, -420, -900], tilt: [0.3, 0.4, 0.5], radius: 200,
    make: () => makeGalaxy({ type: 'elliptical', seed: 21, radius: 200, count: 220000, spin: 0.004 }) },
  { id: 'lyra', name: 'Lyra Bar', kind: 'Barred spiral', line: 'A bar of light sweeps across its sky. Draw with light, and the bar plays what you drew.',
    pos: [1000, 650, 1500], tilt: [1.0, 0.2, -0.3], radius: 220, game: 'sketch',
    make: () => makeGalaxy({ type: 'barred', seed: 31, radius: 220, count: 260000, arms: 2, pitch: 0.36, bar: 0.3,
      armColor: [0.55, 0.72, 1.0] }) },
  { id: 'ember', name: 'Ember Pillars', kind: 'Dark-pillar nebula', line: 'Towers of dust lit from within by newborn stars. Tonight a colossus plays a live show — and then its fists are yours.', game: 'vj',
    pos: [-1300, -500, 1300], tilt: [0, 0.3, 0.2], radius: 260,
    make: () => makeNebula({ seed: 9, radius: 260, colA: [0.75, 0.28, 0.06], colB: [1.0, 0.62, 0.2], colC: [1.0, 0.95, 0.8],
      density: 7, glow: 1.0, stars: 1200, stretch: [1.3, 0.6, 1.3] }) },
  { id: 'cygnus', name: 'Cygnus Drift', kind: 'Flocculent spiral', line: 'Many soft, broken arms scattered with pink star forges.',
    pos: [-350, 900, -2400], tilt: [-0.7, 0.2, 0.4], radius: 210,
    make: () => makeGalaxy({ type: 'flocculent', seed: 41, radius: 210, count: 240000, arms: 5, pitch: 0.42,
      coreColor: [1.0, 0.85, 0.65], armColor: [0.7, 0.8, 1.0] }) },
];

// big, faint clouds of gas and dark dust drifting between the worlds (you can fly through them)
const CLOUDS = [
  { pos: [700, 300, 2900], radius: 700, colA: [0.05, 0.12, 0.35], colB: [0.25, 0.1, 0.4], colC: [0.5, 0.45, 0.7], density: 1.6, glow: 0.5, seed: 51 },
  { pos: [-700, -150, -400], radius: 650, colA: [0.02, 0.015, 0.012], colB: [0.05, 0.03, 0.02], colC: [0.1, 0.08, 0.06], density: 3.0, glow: 0.15, seed: 52 },
  { pos: [1500, 200, 300], radius: 800, colA: [0.3, 0.06, 0.12], colB: [0.08, 0.15, 0.35], colC: [0.6, 0.5, 0.6], density: 1.2, glow: 0.45, seed: 53 },
  { pos: [-2000, 300, 200], radius: 900, colA: [0.08, 0.2, 0.3], colB: [0.03, 0.05, 0.12], colC: [0.4, 0.5, 0.6], density: 1.3, glow: 0.4, seed: 54 },
  { pos: [300, -900, -1600], radius: 750, colA: [0.02, 0.015, 0.015], colB: [0.04, 0.03, 0.03], colC: [0.1, 0.08, 0.08], density: 2.6, glow: 0.1, seed: 55 },
];

/* ---------------- renderer, camera, scene ---------------- */
const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);
const camera = new THREE.PerspectiveCamera(60, 1, 0.5, 40000);
// the opening shot: far out, then a flight in through the blue cloud
const HOME = { pos: new THREE.Vector3(420, 260, 1250), target: new THREE.Vector3(-60, 20, -60) };
camera.position.set(1400, 700, 5200);
camera.lookAt(HOME.target);

const nav = new Navigator(camera, canvas);

// sky and far stars follow the camera: they are "infinitely" far away
const sky = makeSky();
const starfield = makeStarfield();
scene.add(sky, starfield);
// near space: fine dust with warp streaks, and a sparser layer of distant-but-reachable stars
const dust = makeDust({ count: 26000, size: 1600, seed: 5, bright: 0.3, dot: 2.0, streaks: 5000 });
const nearStars = makeDust({ count: 6000, size: 9000, seed: 6, tint: [1, 0.95, 0.9], bright: 0.9, dot: 5 });
scene.add(dust, nearStars);

const allMaterials = [...starfield.userData.materials, ...dust.userData.materials, ...nearStars.userData.materials];
const volumes = [];
// debug: ?only=aurelia,kharon shows just those worlds
const ONLY = new URLSearchParams(location.search).get('only');
for (const w of WORLDS) {
  if (ONLY && !ONLY.split(',').includes(w.id)) { w.group = new THREE.Group(); w.group.userData = { spin: 0, materials: [] }; continue; }
  const g = w.make();
  g.position.set(...w.pos);
  g.rotation.set(...w.tilt);
  scene.add(g);
  w.group = g;
  allMaterials.push(...g.userData.materials);
  if (g.userData.volume) volumes.push(g.userData.volume);
}
if (!ONLY) for (const c of CLOUDS) {
  const g = makeNebula({ ...c, stars: 0 });
  g.position.set(...c.pos);
  g.userData.volume.uniforms.uStretch.value.set(1, 0.55, 1.2);
  scene.add(g);
  volumes.push(g.userData.volume);
}

// the harp played inside a world, and its sounds (the browser only allows audio after a click or key press)
const audio = new HarpAudio('../data/');
const harp = new Harp({ scene, camera, audio, canvas: document.getElementById('harpHud') });
const sketch = new Sketch({ scene, camera, audio, canvas: document.getElementById('harpHud') });
allMaterials.push(...harp.materials, ...sketch.materials);
const talk = new Talk({ scene, camera, canvas: document.getElementById('harpHud') });
// the talking presence is rebuilt on every visit: keep its star material sized like the rest
let talkMat = null;
talk.onMaterials = (m) => {
  if (talkMat) allMaterials.splice(allMaterials.indexOf(talkMat), 1);
  talkMat = m; allMaterials.push(m); resize();
};
harp.tip = document.getElementById('harpTip').innerHTML;
// each world has its own game inside (default: the constellation harp)
const vj = new VJ({ scene, camera, renderer, audio });
allMaterials.push(...vj.materials);
vj.onLeave = () => leaveWorld();          // both hands on your head
const GAMES = { harp, sketch, talk, vj };
const gameFor = (w) => GAMES[w.game || 'harp'];
let game = null;   // the game being played right now
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => audio.unlock(), { capture: true });

// distance from a point to the nearest world's edge (sets flying speed)
const tmpV = new THREE.Vector3();
nav.nearest = (p) => Math.max(8, Math.min(...WORLDS.map((w) => tmpV.set(...w.pos).distanceTo(p) - w.radius * 0.9)));

/* ---------------- post-processing ---------------- */
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
// soft-limit very bright HDR pixels (thousands of stacked stars) so bloom stays round instead of boxy
composer.addPass(new ShaderPass({
  uniforms: { tDiffuse: { value: null } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
    void main(){ vec3 c = texture2D(tDiffuse, vUv).rgb; float m = max(max(c.r, c.g), c.b);
      gl_FragColor = vec4(m > 2.0 ? c * (2.0 + 2.0 * (1.0 - exp(-(m - 2.0) / 2.0))) / m : c, 1.0); }`,
}));
// motion trails for the live show (off everywhere else)
const trails = new AfterimagePass(0);
trails.enabled = false;
composer.addPass(trails);
const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.7, 0.45, 0.8);
composer.addPass(bloom);
composer.addPass(new OutputPass());
const finish = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uFade: { value: 0 }, uWarp: { value: 0 }, uFlash: { value: 0 }, uGlitch: { value: 0 }, uKaleido: { value: 0 },
    uCracks: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0.5, 0.5, 0, 0)) }, uShatter: { value: 0 }, uHue: { value: 0 }, uAspect: { value: 1.78 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uTime, uFade, uWarp, uFlash, uGlitch, uKaleido, uShatter, uHue, uAspect; uniform vec4 uCracks[4]; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    vec3 hueShift(vec3 c, float a){ const vec3 k = vec3(0.57735); float ca = cos(a); return c * ca + cross(k, c) * sin(a) + k * dot(k, c) * (1.0 - ca); }
    // glass cracked by a punch at p (x, y, strength, seed): spokes and broken rings; returns the line, shifts uv
    float crack(inout vec2 uv, vec4 C){
      vec2 q = (uv - C.xy) * vec2(uAspect, 1.0);
      float r = length(q), a = atan(q.y, q.x) / 6.2831853 + 0.5, N = 13.0, S = C.w;
      float sec = floor(a * N), fa = fract(a * N);
      float at = 0.2 + 0.6 * h(vec2(sec, S));
      float da = abs(fa - at) / N * 6.2831853 * r + 0.004 * sin(r * 90.0 + sec);
      float reach = 0.25 + 0.5 * h(vec2(sec + 7.0, S));
      float spoke = smoothstep(0.0022, 0.0, da) * smoothstep(reach, reach * 0.3, r);
      float rr = r * 10.0 + h(vec2(sec, S + 3.0)) * 0.9, ri = floor(rr), rf = fract(rr);
      float ring = smoothstep(0.03, 0.0, min(rf, 1.0 - rf)) * step(0.4, h(vec2(sec, ri + S))) * smoothstep(0.55, 0.05, r);
      uv += (vec2(h(vec2(sec, ri)), h(vec2(ri, sec))) - 0.5) * 0.014 * C.z * smoothstep(0.5, 0.0, r);
      return max(spoke, ring) * min(C.z, 1.0);
    }
    void main(){
      vec2 uv = vUv;
      // kaleidoscope (live show only): the screen folds into six mirrored slices; uKaleido blends it in
      if (uKaleido > 0.01) {
        vec2 q = (uv - 0.5) * vec2(1.6, 1.0);
        float r = length(q), a = atan(q.y, q.x), seg = 6.2831853 / 6.0;
        a = mod(a + uTime * 0.3, seg); a = abs(a - seg * 0.5);
        uv = mix(uv, vec2(cos(a), sin(a)) * r / vec2(1.6, 1.0) + 0.5, min(uKaleido, 1.0));
      }
      // glitch (live show only): horizontal slices jump sideways, colours split
      if (uGlitch > 0.001) {
        float band = floor(uv.y * 28.0), tick = floor(uTime * 24.0);
        float on = step(1.0 - 0.35 * min(uGlitch, 1.0), h(vec2(band, tick)));
        uv.x += (h(vec2(band * 1.7, tick + 3.0)) - 0.5) * 0.08 * uGlitch * on;
      }
      // cracked glass (live show only): up to four punches, each fading on its own
      float crackLine = 0.0;
      for (int i = 0; i < 4; i++) if (uCracks[i].z > 0.002) crackLine = max(crackLine, crack(uv, uCracks[i]));
      // the whole screen shatters into triangles that fall away (live show only): pieces show the old picture,
      // dimmed; behind them the new one, colour-shifted, breaks through
      float shard = 0.0, edge = 0.0, behind = 0.0;
      if (uShatter > 0.0) {
        vec2 G = vec2(10.0, 6.0);
        float row0 = floor(uv.y * G.y);
        behind = 1.0;
        for (int k = 0; k < 7; k++) {
          float row = row0 + float(k);
          if (row >= G.y) break;
          bool hitIt = false;
          float sh = h(vec2(row, 9.1));                                    // each row of glass is offset sideways
          for (int tri = 0; tri < 2; tri++) {
            float col = floor(uv.x * G.x + sh);
            vec2 id = vec2(col, row) + float(tri) * 37.0;
            float delay = 0.12 + 0.45 * h(id + 1.3) + (G.y - row) * 0.02;
            float ft = max(0.0, uShatter - delay);
            float fall = ft * ft * (2.5 + 2.0 * h(id + 4.1));
            vec2 q = vec2(uv.x, uv.y + fall);
            vec2 f = vec2(q.x * G.x + sh - col, q.y * G.y - row);
            if (f.y < 0.0 || f.y >= 1.0) continue;
            // each cell is split by a slanted cut between random points on its top and bottom edges
            float ca = 0.15 + 0.7 * h(vec2(col, row) + 2.7), cb = 0.15 + 0.7 * h(vec2(col, row) + 5.9);
            float dd = f.x - mix(ca, cb, f.y);
            if ((tri == 0) != (dd > 0.0)) continue;
            float e = min(min(min(f.x, 1.0 - f.x) * 0.6, min(f.y, 1.0 - f.y)), abs(dd) * 0.7);
            edge = smoothstep(0.014, 0.0, e) * (1.0 - smoothstep(0.0, 0.4, ft));
            uv = q + (h(id) - 0.5) * 0.01 * min(ft * 4.0, 1.0);
            shard = 1.0 - ft * 0.9; behind = 0.0; hitIt = true;
            break;
          }
          if (hitIt) break;
        }
      }
      vec2 d = uv - 0.5;
      // lens: colour fringes toward the edges, stronger while travelling fast
      float ab = (0.0015 + 0.009 * uWarp) * dot(d, d) * 4.0;
      vec2 split = vec2(0.006 * uGlitch, 0.0);
      vec3 c = vec3(texture2D(tDiffuse, uv + d * ab + split).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - d * ab - split).b);
      c += uFlash * vec3(0.9, 0.92, 1.0);
      c += crackLine * vec3(1.4, 1.45, 1.6);
      if (uShatter > 0.0) {
        c = behind > 0.5 ? c * 1.3 + (1.0 - uShatter) * 0.4 : hueShift(c, -2.2 * uHue) * (0.55 + 0.25 * shard);   // pieces keep the old colours
        c += edge * vec3(1.3, 1.35, 1.5);
      }
      if (uHue > 0.001) c = hueShift(c, 2.2 * uHue);                     // after breaking through: another universe's colours
      c *= 1.0 - smoothstep(0.38, 0.98, length(d * vec2(1.1, 1.0)));      // vignette
      c += (h(vUv * 1000.0 + uTime) - 0.5) * 0.016;                         // film grain
      gl_FragColor = vec4(c * uFade, 1.0);
    }`,
});
composer.addPass(finish);

// render resolution: full by default; only lowered if a weak GPU cannot keep up
const PR_MAX = Math.min(devicePixelRatio, 2), PR_MIN = Math.min(PR_MAX, 0.75);
let PR = PR_MAX;
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setPixelRatio(PR);
  composer.setPixelRatio(PR);
  renderer.setSize(w, h, false);
  composer.setSize(w, h);
  bloom.setSize(w * PR, h * PR);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  const scale = (h * PR) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
  for (const m of allMaterials) { m.uniforms.uScale.value = scale; m.uniforms.uPR.value = PR; }
  for (const v of volumes) v.uniforms.uSteps.value = w * h * PR * PR > 4e6 ? 44 : 60;
}
addEventListener('resize', resize);
resize();

let fpsFrames = 0, fpsT0 = performance.now();
function adaptResolution(now) {
  fpsFrames++;
  if (now - fpsT0 < 1000) return;
  const fps = fpsFrames * 1000 / (now - fpsT0);
  fpsFrames = 0; fpsT0 = now;
  let next = PR;
  if (fps < 40) next = Math.max(PR_MIN, PR * (fps < 20 ? 0.7 : 0.85));
  else if (fps > 57) next = Math.min(PR_MAX, PR * 1.1);
  if (Math.abs(next - PR) > 0.02) { PR = next; resize(); }
}

/* ---------------- labels, hover, travel ---------------- */
const labels = document.getElementById('labels');
for (const w of WORLDS) {
  const el = document.createElement('button');
  el.className = 'label';
  el.innerHTML = `<i></i><b>${w.name}</b><small>${w.kind}</small>`;
  el.onclick = () => visit(w);
  labels.appendChild(el);
  w.label = el;
}

let current = null, inHarp = false, harpWorld = null;
export function visit(w) {
  current = null;
  setPanel(null);
  const up = new THREE.Vector3(0, 1, 0).applyEuler(w.group.rotation);
  nav.visit(new THREE.Vector3(...w.pos), w.radius, up, () => { current = w; setPanel(w); });
}
export function goHome() {
  current = null;
  setPanel(null);
  nav.goto(HOME.pos, HOME.target);
}
nav.onLeave = () => { current = null; setPanel(null); };

// enter a world: fly inside, park the camera, and bring up its harp
function enterWorld(w) {
  if (!w || inHarp) return;
  audio.unlock();
  inHarp = true; harpWorld = w; current = null;
  setPanel(null);
  document.body.classList.add('in-harp');
  document.getElementById('harpName').textContent = w.name;
  game = gameFor(w);
  document.getElementById('harpTip').innerHTML = game.tip;
  const view = game.viewFor(w);
  const g = game;
  nav.goto(view.pos, view.target, () => { nav.locked = true; g.start(w, view); });
}
function leaveWorld() {
  if (!inHarp) return;
  game && game.stop();
  game = null;
  nav.locked = false; inHarp = false;
  document.body.classList.remove('in-harp');
  const w = harpWorld; harpWorld = null;
  visit(w);                                   // back out to the orbit around it
}
document.getElementById('enterBtn').onclick = () => enterWorld(current);
document.getElementById('leaveBtn').onclick = leaveWorld;
document.getElementById('clearBtn').onclick = () => game && game.clear();

const panel = document.getElementById('panel');
function setPanel(w) {
  panel.classList.toggle('show', !!w);
  document.body.classList.toggle('visiting', !!w);
  if (!w) return;
  panel.querySelector('.kind').textContent = w.kind;
  panel.querySelector('h2').textContent = w.name;
  panel.querySelector('p').textContent = w.line;
}
document.getElementById('backBtn').onclick = goHome;
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') (inHarp ? leaveWorld() : goHome());
  else if (e.key === 'Enter' && current && !inHarp) enterWorld(current);
});

const mouse = { x: -1, y: -1 };
addEventListener('pointermove', (e) => { mouse.x = e.clientX; mouse.y = e.clientY; });
let downAt = null;
canvas.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; mouse.x = e.clientX; mouse.y = e.clientY; updateLabels(); });
canvas.addEventListener('pointerup', (e) => {
  if (!inHarp && downAt && Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) < 5 && hovered && hovered !== current) visit(hovered);
  downAt = null;
});

let hovered = null;
const v = new THREE.Vector3();
function updateLabels() {
  const W = innerWidth, H = innerHeight;
  const scale = H / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
  hovered = null;
  let best = 1e9;
  for (const w of WORLDS) {
    v.set(...w.pos);
    const dist = camera.position.distanceTo(v);
    v.project(camera);
    const visible = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
    const x = (v.x * 0.5 + 0.5) * W, y = (-v.y * 0.5 + 0.5) * H, rpx = w.radius * scale / dist;
    w.scr = { x, y, r: rpx, visible };
    w.label.style.transform = `translate(${x}px, ${y + Math.min(rpx * 0.75, 240) + 12}px)`;
    // labels fade with distance; hidden when the world fills the view or is the one we are visiting
    const show = visible && rpx < Math.min(W, H) * 0.5 && w !== current && !nav.travel && !inHarp;
    w.label.classList.toggle('hidden', !show);
    w.label.style.setProperty('--o', Math.min(1, 0.35 + rpx / 120).toFixed(2));
    const dm = Math.hypot(mouse.x - x, mouse.y - y);
    if (show && dm < Math.max(30, rpx * 0.9) && dm < best) { best = dm; hovered = w; }
  }
  for (const w of WORLDS) w.label.classList.toggle('hover', w === hovered);
  canvas.style.cursor = hovered ? 'pointer' : nav.drag ? 'grabbing' : 'grab';
}

/* ---------------- loop ---------------- */
const clock = new THREE.Clock();
let fade = 0, started = false, warp = 0;
function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime;
  if (!started && t > 0.4) { started = true; nav.goto(HOME.pos, HOME.target); }   // opening flight

  nav.update(dt);
  sky.position.copy(camera.position);
  starfield.position.copy(camera.position);
  for (const d of [dust, nearStars]) { d.userData.uniforms.uCam.value.copy(camera.position); d.userData.uniforms.uVel.value.copy(nav.velocity); }

  for (const w of WORLDS) w.group.rotateY(w.group.userData.spin * dt);
  for (const m of allMaterials) m.uniforms.uTime.value = t;
  for (const vol of volumes) vol.uniforms.uTime.value = t;
  harp.update(dt, performance.now(), nav.locked);
  sketch.update(dt, performance.now());
  talk.update(dt, performance.now());
  vj.update(dt, performance.now());

  updateLabels();
  fade = Math.min(1, fade + dt * 0.45);
  warp += (Math.min(1, nav.velocity.length() / 3000) - warp) * (1 - Math.exp(-dt * 5));
  finish.uniforms.uFade.value = fade * fade * (3 - 2 * fade);
  finish.uniforms.uTime.value = t;
  finish.uniforms.uWarp.value = warp;
  // a live show adds its own screen effects: flashes, glitches and extra bloom on the beat
  const P = game && game.post;
  finish.uniforms.uFlash.value = P ? P.flash : 0;
  finish.uniforms.uGlitch.value = P ? P.glitch : 0;
  bloom.strength = 0.7 + (P ? P.bloom : 0);
  finish.uniforms.uKaleido.value = P && P.kaleido ? P.kaleido : 0;
  finish.uniforms.uShatter.value = P && P.shatter ? P.shatter : 0;
  finish.uniforms.uHue.value = P && P.hue ? P.hue : 0;
  finish.uniforms.uCracks.value.forEach((v, i) => { const c = P && P.cracks && P.cracks[i]; if (c) v.set(c.x, c.y, c.s, c.seed); else v.z = 0; });
  finish.uniforms.uAspect.value = innerWidth / innerHeight;
  trails.enabled = !!(P && P.trail > 0);
  trails.uniforms.damp.value = P ? P.trail : 0;
  composer.render();
  adaptResolution(performance.now());
}
frame();
document.body.classList.add('ready');

// hand control drives the same navigation as the mouse
// the world nearest the screen centre (the hand HUD locks onto it)
function lockTarget() {
  const cx = innerWidth / 2, cy = innerHeight / 2;
  let best = null, bd = 1e9;
  for (const w of WORLDS) {
    const k = w.scr;
    if (!k || !k.visible || w === current || nav.travel) continue;
    const d = Math.hypot(k.x - cx, k.y - cy);
    if (d < Math.max(innerHeight * 0.1, k.r * 0.6) && d < bd) { bd = d; best = w; }
  }
  return best && { world: best, x: best.scr.x, y: best.scr.y, r: best.scr.r };
}
const handDir = new THREE.Vector3();
const handApi = {
  look: (dx, dy) => nav.look(dx, dy),
  // fly along the ray through the hand cursor; flying forward also turns gently toward it
  zoom: (amount, p, boost) => {
    if (!p) return nav.push(amount);
    if (nav.mode === 'orbit') {
      if (!boost) return nav.push(amount);    // one hand near a world: zoom in / out
      nav.toFree();                           // two-hand boost breaks out of the orbit
    }
    handDir.set(p.x / innerWidth * 2 - 1, -(p.y / innerHeight) * 2 + 1, 0.5).unproject(camera).sub(camera.position).normalize();
    nav.pushToward(amount, handDir);
    if (amount > 0) nav.look((p.x - innerWidth / 2) * 0.008, (p.y - innerHeight / 2) * 0.008);
  },
  setPointer: (p) => { mouse.x = p ? p.x : -1e4; mouse.y = p ? p.y : -1e4; },
  hovered: () => hovered,
  current: () => current,
  visit: (w) => visit(w),
  inHarp: () => inHarp && nav.locked,
  camArea: () => (inHarp && nav.locked && game && game.camArea) || null,
  maxHands: () => (inHarp && nav.locked && game && game.maxHands) || 2,
  harpHands: (list, now) => game && game.setHands(list, now),
};
initHands(handApi);

// laptops often run the browser on the weak integrated GPU: say so, because it halves the image quality
{
  const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
  if (/Intel|Radeon\(TM\) Graphics|Microsoft Basic/i.test(gpu) && !/NVIDIA|GeForce|RTX/i.test(gpu)) {
    const n = document.createElement('div');
    n.className = 'gpu-note';
    n.innerHTML = `<b>Running on integrated graphics</b> (${gpu.replace(/^ANGLE \(|\)$/g, '').split(',').slice(0, 2).join(',')}).<br>
      For full quality, set this browser to the high-performance GPU in Windows Settings → Display → Graphics, then restart it.
      <button aria-label="Dismiss">×</button>`;
    n.querySelector('button').onclick = () => n.remove();
    document.body.appendChild(n);
  }
}

// ?debug: show which GPU the browser uses, the render scale and the frame rate
if (new URLSearchParams(location.search).has('debug')) {
  window.__uni = { nav, camera, lockTarget: () => lockTarget(), WORLDS, hands: handApi, harp, sketch, talk, vj, audio, visit, enterWorld, leaveWorld };   // for testing gestures without a camera
  const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
  const gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:9;font:12px/1.5 monospace;color:#9fe;background:rgba(0,0,0,.6);padding:8px 10px;border-radius:6px;pointer-events:none';
  document.body.appendChild(box);
  let n = 0, t0 = performance.now();
  (function tick(now) {
    requestAnimationFrame(tick);
    n++;
    if (now - t0 < 500) return;
    box.textContent = `GPU: ${gpu}
render scale: ${PR.toFixed(2)} (max ${PR_MAX.toFixed(2)}) · ${innerWidth}x${innerHeight}
fps: ${(n * 1000 / (now - t0)).toFixed(0)}`;
    box.style.whiteSpace = 'pre';
    n = 0; t0 = now;
  })(performance.now());
}
