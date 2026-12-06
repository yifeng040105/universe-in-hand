// Universe in Hand — Ember Stage: a live electronic show inside the Ember Pillars.
// A colossus of star-marble, a bust as tall as the sky, between fluted pillars of light. Its shell is cracked
// and the cracks open onto the cosmos inside; every drop shatters it a little more. The music (vjmusic.js) is
// synthesised live: a long build, three beats of silence in the dark, then the drop.
// First it is a show: the colossus performs on its own, with its whole body. After the first drop it is yours:
// your hands are its fists. It follows them, clenches when you clench, and when you punch toward the screen it
// punches you — the screen cracks like glass. The music carries on by itself; you play along with it.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { shape } from './pose.js?v=26';
import { Music } from './vjmusic.js?v=26';

const HEIGHT = 100;               // first guess at the colossus's height
const TORSO = 52;                 // hips to head, in world units: this sets the real size (hips at y = 0)
const PUNCH_S = 0.34;             // a punch: out and back, in seconds
const PUNCH_HIT = 0.3;            // the share of it spent going out (the hit lands there)
const UPPER_S = 0.42;             // an uppercut takes a little longer
const COMBO_GAP = 1.8;            // seconds between hits before the combo is lost
const TIERS = { 4: 'LASER STORM', 8: 'BREAK THROUGH', 0: 'SUPERNOVA' };   // combo % 12 → what it unleashes

// poses for the show, in stage space (x = the colossus's left, which is the viewer's right; y up; z toward you):
// L / R arm = directions of [upper arm, forearm] (R mirrors L unless given);
// body = tw (twist), ti (lean sideways), be (bend forward), hy / hp / hr (head turn / nod down / tilt); fist 0..1
const P = {
  rest: { L: [[0.28, -1, 0.12], [0.15, -1, 0.42]], fist: 0.2 },
  bow: { L: [[0.3, -0.9, -0.3], [0.2, -1, -0.2]], body: { be: 0.45, hp: 0.45 }, fist: 0.2 },
  guard: { L: [[0.45, -0.55, 0.7], [-0.35, 0.85, 0.4]], body: { be: 0.06 } },
  cross: { L: [[0.32, -0.42, 0.85], [-1, 0.78, 0.25]], R: [[-0.36, -0.5, 0.78], [1, 0.55, 0.42]], body: { be: 0.1, hp: 0.12 } },
  spread: { L: [[1, 0.06, 0.12], [1, 0.1, 0.2]], body: { hp: -0.12 } },
  raise: { L: [[0.55, 0.85, 0.1], [0.28, 1, 0.08]], body: { hp: -0.32, be: -0.1 } },
  flex: { L: [[1, 0.12, 0.05], [0.08, 1, 0.3]], body: { hp: -0.05 } },
  point: { L: [[0.35, 0.5, 0.8], [0.2, 0.55, 0.8]], R: [[-0.28, -1, 0.12], [-0.15, -1, 0.42]], body: { tw: 0.25, hy: 0.3, hp: -0.15 } },
  think: { L: [[0.2, -0.9, 0.4], [-0.9, 0.1, 0.4]], R: [[-0.3, -0.85, 0.45], [0.55, 0.8, 0.25]], body: { hr: 0.18, hp: 0.22, hy: -0.12, ti: 0.06 }, fist: 0.5 },
  chest: { L: [[0.28, -1, 0.12], [0.15, -1, 0.42]], R: [[-0.45, -0.7, 0.55], [0.9, 0.35, 0.35]], body: { tw: -0.18, hp: 0.12 } },
  skyward: { L: [[0.12, 1, 0.05], [0.05, 1, 0.05]], R: [[-0.3, -1, 0.15], [-0.1, -1, 0.4]], body: { ti: -0.14, hp: -0.42, hy: 0.15 } },
  roar: { L: [[1, -0.25, 0.2], [0.25, -1, 0.35]], body: { hp: -0.38, be: -0.14 } },
  slam: { L: [[0.25, -0.3, 0.95], [0.1, -1, 0.45]], body: { be: 0.32, hp: 0.38 } },
  hook: { L: [[0.2, 0.05, 1], [-0.7, 0.1, 0.7]], R: [[-0.45, -0.55, 0.7], [0.35, 0.85, 0.4]], body: { tw: -0.38, ti: 0.06 } },
  uppercut: { L: [[0.3, -0.5, 0.8], [0.05, 1, 0.35]], R: [[-0.45, -0.55, 0.7], [0.35, 0.85, 0.4]], body: { tw: -0.22, be: -0.06, hp: -0.12 } },
  jab: { L: [[0.12, 0.08, 1], [0.05, 0.08, 1]], body: { be: 0.12 } },
  hug: { L: [[0.6, -0.05, 0.8], [-0.65, 0, 0.75]], body: { be: 0.14, hp: 0.16 }, fist: 0.3 },
  lean: { L: [[0.9, -0.4, 0.2], [0.8, -0.5, 0.3]], body: { ti: 0.26, hr: 0.22 } },
};
// four beats per bar in the drop
const COMBOS = [['spread', 'guard', 'spread', 'roar'], ['hook', 'hook-', 'hook', 'uppercut-'], ['slam', 'raise', 'slam', 'roar'],
  ['jab', 'guard', 'jab', 'spread'], ['cross', 'spread', 'cross', 'spread'], ['skyward', 'skyward-', 'raise', 'roar'],
  ['chest', 'chest-', 'hug', 'spread'], ['flex', 'lean', 'lean-', 'flex']];
const BODY0 = { tw: 0, ti: 0, be: 0, hy: 0, hp: 0, hr: 0 };
const flipX = (a) => a.map(([x, y, z]) => [-x, y, z]);
// a pose's directions and body; "name-" is its mirror image (the other arm, the other way)
function pose(name) {
  const m = name.endsWith('-'), p = P[m ? name.slice(0, -1) : name] || P.rest;
  let L = p.L, R = p.R || flipX(p.L);
  const body = { ...BODY0, ...(p.body || {}) };
  if (m) {
    [L, R] = [flipX(R), flipX(L)];
    for (const k of ['tw', 'ti', 'hy', 'hr']) body[k] = -body[k];
  }
  return { dirs: [L[0], L[1], R[0], R[1]].map((d) => new THREE.Vector3(...d).normalize()), body, fist: p.fist ?? 1 };
}
const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

const NOISE = /* glsl */`
  float h31(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  vec3 h33(vec3 p){ return vec3(h31(p), h31(p + 17.17), h31(p + 41.3)); }
  float vnoise(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }
  float fbm(vec3 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p *= 2.03; a *= 0.5; } return s; }
`;
// the colossus has no base: from the waist down it burns away into stardust. Measured in its rest pose
// (vRest), from the hips (0) to the head (1), so its arms never burn when they swing down
const VERT_DISSOLVE = (v) => 'varying vec3 vRest;\n' + v.replace('#include <begin_vertex>', '#include <begin_vertex>\n vRest = position;');
const FRAG_DISSOLVE = 'uniform vec3 uHipR, uAxisR; uniform float uDisH, uDisW, uTime, uF; varying vec3 vRest;\n' + NOISE + /* glsl */`
  float dissolve(){
    float hh = dot(vRest - uHipR, uAxisR);
    float dn = fbm(vRest * uF * 3.0 + vec3(0.0, uTime * 0.35, 0.0));
    float edge = hh - uDisH + (dn - 0.5) * uDisW;
    if (edge < 0.0) discard;
    return 1.0 - smoothstep(0.0, uDisW * 0.4, edge);
  }
`;
// the dark joints burn away the same way
function jointDissolve(m, U) {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U);
    s.vertexShader = VERT_DISSOLVE(s.vertexShader);
    s.fragmentShader = FRAG_DISSOLVE + s.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      float burn = dissolve(); totalEmissiveRadiance += vec3(0.8, 0.5, 1.0) * burn * 2.0;`);
  };
}
// the colossus: opal. Pearl-white stone whose colours shift as you look across it, with nebula clouds and pinpoint
// stars glowing at several depths beneath the surface (they slide against each other as the camera moves) and a
// rainbow atmosphere along its outline, tinted by the light falling on it. Thin cracks glow with the cosmos inside;
// where the shell breaks away you look straight into it.
function colossusMaterial(U, env) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.32, metalness: 0.0, side: THREE.DoubleSide, envMap: env, envMapIntensity: 0.55 });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U);
    s.vertexShader = VERT_DISSOLVE(s.vertexShader);
    s.fragmentShader = 'uniform float uCrack, uBreak, uGlow, uRimI; uniform vec3 uTint, uRim;\n' + FRAG_DISSOLVE + /* glsl */`
      float crackEdge(vec3 p){ vec3 i = floor(p), f = fract(p); float d1 = 8.0, d2 = 8.0;
        for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
          vec3 g = vec3(x, y, z), r = g + h33(i + g) - f; float d = dot(r, r);
          if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d; }
        return sqrt(d2) - sqrt(d1); }
      vec3 cosmos(vec3 p){
        float n = fbm(p * uF * 2.0 + vec3(0.0, uTime * 0.06, 0.0));
        vec3 c = mix(vec3(0.04, 0.08, 0.55), vec3(0.85, 0.18, 0.75), smoothstep(0.35, 0.7, n));
        c = mix(c, uTint, smoothstep(0.5, 0.8, fbm(p * uF * 3.0 - uTime * 0.04)));
        return c * 1.6 + pow(h31(floor(p * uF * 22.0)), 60.0) * 8.0;
      }
      // the nebula inside, seen through the glass: four layers at increasing depth along the view ray
      vec3 deep(vec3 P, vec3 V){
        vec3 acc = vec3(0.0);
        for (int i = 0; i < 4; i++) {
          float fi = float(i), d = 0.025 + fi * 0.07;
          vec3 q = (P - V * d) * uF;
          float n = fbm(q * 1.5 + vec3(0.0, uTime * 0.05, fi * 3.1));
          vec3 c = mix(vec3(0.06, 0.08, 0.4), vec3(0.8, 0.22, 0.72), smoothstep(0.42, 0.75, n));
          c = mix(c, uTint, smoothstep(0.55, 0.85, fbm(q * 2.2 - uTime * 0.03 + fi)));
          acc += c * pow(smoothstep(0.45, 0.85, n), 1.5) * (0.7 - fi * 0.13);
          // pinpoint stars: a round dot at a random spot in some of the cells
          vec3 g = q * 30.0 + fi * 7.0, cell = floor(g);
          vec3 off = fract(g) - 0.5 - (h33(cell) - 0.5) * 0.6;
          float st = smoothstep(0.16, 0.0, length(off)) * step(0.9, h31(cell + 11.0));
          acc += vec3(1.0, 0.95, 0.9) * st * (2.2 - fi * 0.4) * (0.55 + 0.45 * sin(uTime * 3.0 + h31(cell + 3.0) * 60.0));
        }
        return acc;
      }
    ` + s.fragmentShader.replace('#include <emissivemap_fragment>', /* glsl */`#include <emissivemap_fragment>
      vec3 P = vRest;
      // below the chest it comes apart into stardust: a ragged burning edge, nothing under it
      float burn = dissolve();
      totalEmissiveRadiance += cosmos(P) * burn * 2.2 + vec3(1.0, 0.75, 0.95) * pow(burn, 5.0) * 2.0;
      // opal: pearl-white stone with play-of-colour that shifts as you look across it, nebula and pinpoint
      // stars glowing softly beneath the surface, a rainbow atmosphere along its outline
      vec3 V = normalize(vViewPosition);
      float nv = abs(dot(normal, V)), fres = pow(1.0 - nv, 2.6);
      float ph = fbm(P * uF * 1.3 + vec3(0.0, uTime * 0.03, 0.0)) * 3.0 + nv * 2.2 + uTime * 0.05;
      vec3 opal = mix(vec3(1.0), 0.5 + 0.5 * cos(6.2831 * (ph + vec3(0.0, 0.33, 0.67))), 0.6);
      float flecks = smoothstep(0.5, 0.8, fbm(P * uF * 4.0 + 2.0));
      diffuseColor.rgb = vec3(0.62, 0.6, 0.68) * mix(vec3(1.0), opal * opal, 0.55 + 0.4 * flecks);
      totalEmissiveRadiance += opal * opal * flecks * 0.2 * uGlow + deep(P, V) * uGlow * 0.3 * (1.0 - fres)
        + mix(uRim, opal, 0.5) * fres * uRimI * 0.8;
      float region = smoothstep(0.4, 0.52, fbm(P * uF * 0.9 + 7.3));
      float crack = (1.0 - smoothstep(0.025, 0.11, crackEdge(P * uF))) * region;
      // broken shell: uBreak is roughly the fraction of the surface that has fallen away
      float hole = clamp((fbm(P * uF * 1.4 + 3.1) - 0.27) / 0.42, 0.0, 1.0);
      if (gl_FrontFacing && hole < uBreak) discard;
      float lip = uBreak > 0.001 ? 1.0 - smoothstep(uBreak, uBreak + 0.06, hole) : 0.0;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012), max(crack * 0.92, lip));
      totalEmissiveRadiance += cosmos(P) * (crack * uCrack * 0.7 + lip * (0.9 + 0.5 * uCrack));
      if (!gl_FrontFacing) { diffuseColor.rgb = vec3(0.0); totalEmissiveRadiance = cosmos(P * 1.7) * 1.4; }
    `);
  };
  return m;
}

const VERT_UV = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';

// a soft round glow for distant stars
function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.08, 'rgba(255,250,255,0.85)'); g.addColorStop(0.25, 'rgba(220,200,255,0.25)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class VJ {
  constructor({ scene, camera, renderer, audio }) {
    this.scene = scene; this.camera = camera; this.audio = audio;
    this.maxHands = 2;
    this.hands = []; this.handsAt = 0;
    this.tip = `A live show. Watch first — after the first drop the colossus is yours<br>
      <span>Open hands steer its arms · fist pushed at the screen: punch · fist swung up: uppercut · both fists: shockwave ·
      both hands open and wide apart: tear it open · chain hits for combos ·
      To leave, pinch thumb, index and middle finger and hold it on the button</span>`;
    this.active = false;
    // what main.js does to the whole screen: cracks = up to 4 points of broken glass {x, y, s, seed}
    this.post = { flash: 0, glitch: 0, bloom: 0, trail: 0, kaleido: 0, shatter: 0, hue: 0, cracks: [] };
    this.ui = { root: document.getElementById('vjUi'), msg: document.getElementById('vjMsg'), sub: document.getElementById('vjSub'),
      combo: document.getElementById('vjCombo'), comboN: document.getElementById('vjComboN'), comboBar: document.getElementById('vjComboBar'), comboHint: document.getElementById('vjComboHint') };

    const pmrem = new THREE.PMREMGenerator(renderer);
    this.env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.U = { uTime: { value: 0 }, uCrack: { value: 0.3 }, uBreak: { value: 0 }, uF: { value: 4 }, uTint: { value: new THREE.Color(0.3, 0.8, 1) },
      uHipR: { value: new THREE.Vector3() }, uAxisR: { value: new THREE.Vector3(0, 1, 0) }, uDisH: { value: 0.2 }, uDisW: { value: 0.28 },
      uGlow: { value: 0.7 }, uRimI: { value: 1 }, uRim: { value: new THREE.Color(0.7, 0.8, 1) } };

    this.stage = new THREE.Group();
    this.stage.visible = false;
    scene.add(this.stage);
    this.materials = [];
    this.glowTex = glowTexture();
    this.buildLights();
    this.buildPillars();
    this.buildLasers();
    this.buildHalo();
    this.buildHaze();
    this.buildEmbers();
    this.buildDust();
    this.buildShards();
    this.buildWaves();
    this.buildFlow();
    this.loading = new GLTFLoader().loadAsync('models/Xbot.glb').then((g) => this.buildColossus(g)).catch((e) => console.warn('colossus', e));
  }

  buildColossus(gltf) {
    const model = gltf.scene;
    const box = new THREE.Box3().setFromObject(model);
    model.scale.setScalar(HEIGHT / (box.max.y - box.min.y));
    const body = colossusMaterial(this.U, this.env);
    const joints = new THREE.MeshStandardMaterial({ color: 0x15171c, metalness: 0.85, roughness: 0.28, envMap: this.env, envMapIntensity: 0.8,
      emissive: new THREE.Color(0.25, 0.75, 1), emissiveIntensity: 0.05 });
    jointDissolve(joints, this.U);
    this.jointMat = joints;
    let geoH = 0;
    model.traverse((o) => {
      if (!o.isMesh) return;
      o.frustumCulled = false;
      o.material = /Joint/i.test(o.name) ? joints : body;
      o.geometry.computeBoundingBox();
      geoH = Math.max(geoH, o.geometry.boundingBox.max.y - o.geometry.boundingBox.min.y);
    });
    this.U.uF.value = 7 / (geoH || 180);
    const bone = (n) => model.getObjectByName('mixamorig' + n);
    this.B = {};
    for (const n of ['Hips', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head']) this.B[n] = bone(n);
    for (const [s, S] of [['L', 'Left'], ['R', 'Right']]) for (const n of ['Arm', 'ForeArm', 'Hand']) this.B[s + n] = bone(S + n);
    this.fingers = [];
    for (const side of ['Left', 'Right']) for (const f of ['Index', 'Middle', 'Ring', 'Pinky']) for (const j of [1, 2, 3]) {
      const b = bone(side + 'Hand' + f + j); if (b) this.fingers.push({ b, side, q0: b.quaternion.clone() });
    }
    for (const n of ['LeftUpLeg', 'RightUpLeg']) { const b = bone(n); if (b) b.scale.setScalar(0.001); }
    // the hips and head in the mesh's rest pose: the axis the dissolve is measured along
    let sk = null;
    model.traverse((o) => { if (o.isSkinnedMesh && !sk) sk = o.skeleton; });
    if (sk) {
      const at = (b) => new THREE.Vector3().setFromMatrixPosition(sk.boneInverses[sk.bones.indexOf(b)].clone().invert());
      const hip = at(this.B.Hips), axis = at(this.B.Head).sub(hip);
      this.U.uHipR.value.copy(hip); this.U.uAxisR.value.copy(axis.divideScalar(axis.lengthSq()));
    }
    this.rest = new Map();
    for (const b of Object.values(this.B)) if (b) this.rest.set(b, b.quaternion.clone());
    this.stage.add(model);
    model.updateMatrixWorld(true);
    const v = new THREE.Vector3(), w = new THREE.Vector3();
    model.scale.multiplyScalar(TORSO / this.B.Hips.getWorldPosition(v).distanceTo(this.B.Head.getWorldPosition(w)));
    model.updateMatrixWorld(true);
    const hp = this.stage.worldToLocal(this.B.Hips.getWorldPosition(new THREE.Vector3()));
    model.position.y -= hp.y;                        // hips at y = 0
    model.updateMatrixWorld(true);
    this.armA = this.B.LArm.getWorldPosition(v).distanceTo(this.B.LForeArm.getWorldPosition(w));
    this.armB = this.B.LForeArm.getWorldPosition(v).distanceTo(this.B.LHand.getWorldPosition(w));
    this.model = model;
    this.model0 = { pos: model.position.clone(), ry: model.rotation.y };
    this.moveP = new THREE.Vector3(); this.moveRy = 0;
    this.cur = pose('rest').dirs;
  }
  buildLights() {
    const g = this.stage, tgt = new THREE.Object3D();
    tgt.position.set(0, 33, 0); g.add(tgt);
    const dl = (color, i, pos) => { const l = new THREE.DirectionalLight(color, i); l.position.set(...pos); l.target = tgt; g.add(l); return l; };
    this.hemi = new THREE.HemisphereLight(0x8090b0, 0x0a0806, 0.25); g.add(this.hemi);
    this.key = dl(0xfff2e6, 1.7, [30, 110, 120]);
    this.rimL = dl(0x88d8ff, 2.0, [-130, 80, -90]);
    this.rimR = dl(0xff8ae0, 2.0, [130, 80, -90]);
    this.top = dl(0xffe2c0, 0.0, [0, 200, 30]);           // the light from the puppeteer's hands
  }
  // light comes from somewhere: shafts from bright distant stars, widening as they cross the stage and fading into
  // the dark beyond it, so they never start or end in thin air
  buildPillars() {
    this.pillars = [];
    const geo = new THREE.CylinderGeometry(1, 1, 1, 40, 1, true);
    geo.translate(0, 0.5, 0);
    const SRC = [[-900, 700, -1400], [950, 640, -1300], [-1500, 240, -700], [1500, 300, -800], [-260, 1400, -900], [420, 1250, -1600]];
    SRC.forEach((src, i) => {
      const m = new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uI: { value: 0.3 }, uColor: { value: new THREE.Color(0.75, 0.85, 1) }, uPh: { value: Math.random() }, uR0: { value: 2.5 }, uR1: { value: 11 } },
        vertexShader: `uniform float uR0, uR1; varying float vL; varying vec2 vUv; varying vec3 vN, vV;
          void main(){ vUv = uv; vL = position.y; vec3 p = position; p.xz *= mix(uR0, uR1, position.y);
            vec4 mv = modelViewMatrix * vec4(p, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
        fragmentShader: `uniform float uTime, uI, uPh; uniform vec3 uColor; varying float vL; varying vec2 vUv; varying vec3 vN, vV;
          void main(){
            float core = pow(abs(dot(normalize(vN), normalize(vV))), 1.6);         // bright through the middle: a shaft of lit dust
            float band = exp(-pow((vL - fract(uTime * 0.12 + uPh)) * 9.0, 2.0));
            float fade = smoothstep(0.0, 0.05, vL) * (1.0 - smoothstep(0.55, 0.95, vL));
            float flutes = 0.75 + 0.25 * cos(vUv.x * 6.2831 * 10.0 + uTime * 0.4);
            gl_FragColor = vec4(uColor * (core * 0.5 + 0.03) * flutes * uI * (1.0 + band * 0.8) * fade, 1.0);
          }`,
        blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      });
      const p = new THREE.Mesh(geo, m);
      p.frustumCulled = false;
      p.position.set(...src);
      p.userData = { src: new THREE.Vector3(...src), i };
      const star = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
      star.position.set(...src); star.scale.setScalar(260);
      p.userData.star = star;
      this.stage.add(p, star);
      this.pillars.push(p);
    });
  }
  // the beams drift slowly over the stage
  aimBeams(T, wild) {
    const tgt = new THREE.Vector3(), dir = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
    for (const p of this.pillars) {
      const i = p.userData.i, s = i % 2 ? 1 : -1, w = 1 + wild * 3;
      tgt.set(s * (20 + 45 * Math.sin(T * 0.13 * w + i)), 24 + 26 * Math.sin(T * 0.11 * w + i * 2), 25 * Math.cos(T * 0.09 * w + i));
      dir.copy(tgt).sub(p.userData.src);
      p.scale.set(1, dir.length() * 1.3, 1);
      p.quaternion.setFromUnitVectors(Y, dir.normalize());
    }
  }
  // lasers fired from emitter stars far behind the colossus, out over its head and past you
  buildLasers() {
    this.lasers = [];
    this.emitters = [[-460, 240, -900], [460, 240, -900], [0, 560, -1000]].map((e) => new THREE.Vector3(...e));
    const geo = new THREE.CylinderGeometry(0.9, 0.9, 1, 6, 1, true);
    geo.translate(0, 0.5, 0);
    const N = 18;
    for (let i = 0; i < N; i++) {
      const m = new THREE.ShaderMaterial({
        uniforms: { uI: { value: 0 }, uColor: { value: new THREE.Color(i % 3 === 0 ? 0xffffff : i % 3 === 1 ? 0x66e0ff : 0xff5ad8) } },
        vertexShader: 'varying float vL; void main(){ vL = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'uniform float uI; uniform vec3 uColor; varying float vL; void main(){ gl_FragColor = vec4(uColor * uI * 1.6 * smoothstep(0.0, 0.03, vL) * (1.0 - smoothstep(0.55, 1.0, vL)) * (0.5 + 0.5 * (1.0 - vL)), 1.0); }',
        blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
      });
      const l = new THREE.Mesh(geo, m);
      l.frustumCulled = false;
      l.userData = { e: i % 3, j: Math.floor(i / 3) };
      l.position.copy(this.emitters[i % 3]);
      l.scale.set(1, 2600, 1);
      l.visible = false;
      this.stage.add(l);
      this.lasers.push(l);
    }
    this.emitterStars = this.emitters.map((e) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: 0xffd6f4, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
      s.position.copy(e); s.scale.setScalar(200);
      this.stage.add(s);
      return s;
    });
  }
  buildHalo() {
    const m = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uI: { value: 0.5 }, uKick: { value: 0 }, uColor: { value: new THREE.Color(1, 0.85, 0.7) } },
      vertexShader: VERT_UV,
      fragmentShader: /* glsl */`uniform float uTime, uI, uKick; uniform vec3 uColor; varying vec2 vUv;
        void main(){
          vec2 p = (vUv - 0.5) * 260.0; float r = length(p), a = atan(p.y, p.x);
          float ring = exp(-abs(r - 48.0) * 0.5);
          float corona = smoothstep(47.0, 49.0, r) * exp(-(r - 48.0) * 0.16) * (0.55 + 0.45 * sin(a * 14.0 + uTime * 0.7) * sin(a * 5.0 - uTime * 0.4));
          float dash = exp(-abs(r - 66.0) * 1.1) * step(0.45, fract(a * 18.0 / 6.2831 + uTime * 0.04)) * 0.6;
          float outer = exp(-abs(r - 92.0) * 2.0) * 0.25;
          float arms = pow(0.5 + 0.5 * sin(a * 2.0 - log(max(r, 1.0)) * 7.0 + uTime * 0.05), 5.0) * smoothstep(50.0, 62.0, r) * exp(-(r - 50.0) * 0.05) * 0.12;
          gl_FragColor = vec4(uColor * (ring * 1.3 + corona * 0.3 + dash * 0.8 + outer + arms) * (uI + uKick) * 0.75, 1.0);
        }`,
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
    });
    this.halo = new THREE.Mesh(new THREE.PlaneGeometry(260, 260), m);
    this.halo.position.set(0, 90, -620);          // a galaxy-sized eclipse far behind it
    this.halo.scale.setScalar(7);
    this.halo.frustumCulled = false;
    this.stage.add(this.halo);
  }
  // nebula clouds the bust dissolves into: soft billboards around and below the waist, always facing you
  buildHaze() {
    const m = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uI: { value: 0.4 }, uTint: this.U.uTint },
      vertexShader: VERT_UV,
      fragmentShader: `uniform float uTime, uI; uniform vec3 uTint; varying vec2 vUv;` + NOISE + `
        void main(){
          vec2 p = vUv - 0.5;
          float n = fbm(vec3(vUv * 3.0 + vec2(uTime * 0.02, -uTime * 0.015), uTime * 0.04));
          float a = smoothstep(0.5, 0.0, length(p)) * (0.25 + 1.0 * n * n);
          vec3 c = mix(vec3(0.35, 0.3, 0.75), uTint, smoothstep(0.4, 0.8, n));
          gl_FragColor = vec4(c * a * uI, a * 0.35);
        }`,
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
    });
    this.haze = [];
    for (const [x, y, z, w] of [[0, -4, 10, 150], [-60, -14, -20, 190], [60, -12, -24, 190], [0, -30, -40, 320], [-150, -6, 30, 220], [150, -8, 20, 220]]) {
      const q = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 0.6), m);
      q.position.set(x, y, z);
      q.renderOrder = 3;
      this.stage.add(q);
      this.haze.push(q);
    }
    this.hazeMat = m;
  }
  // stardust streaming off the burning waist, outward and down into the nebula
  buildDust() {
    const N = 1500, seed = new Float32Array(N * 4);
    for (let i = 0; i < N * 4; i++) seed[i] = Math.random();
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    const m = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uI: { value: 0.6 }, uScale: { value: 1 }, uPR: { value: 1 }, uPush: { value: 0 }, uTint: this.U.uTint },
      vertexShader: `attribute vec4 aSeed; uniform float uTime, uI, uScale, uPush; varying float vA; varying vec3 vC; uniform vec3 uTint;
        void main(){
          float per = 3.0 + aSeed.w * 4.0, ph = fract(uTime / per + aSeed.x);
          float a = aSeed.y * 6.2831, r0 = 5.0 + aSeed.z * 13.0;
          vec3 dir = vec3(cos(a), 0.0, sin(a) * 0.7);
          vec3 p = vec3(dir.x * r0, 2.0 + aSeed.w * 10.0, dir.z * r0);
          p += dir * ph * (14.0 + 40.0 * aSeed.z) * (1.0 + uPush) + vec3(0.0, -ph * (16.0 + 26.0 * aSeed.x), 0.0);
          p.x += sin(uTime * 0.7 + aSeed.y * 30.0) * 2.0 * ph;
          vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv;
          gl_PointSize = max(1.2, (0.4 + aSeed.x) * uScale / -mv.z);
          vA = uI * smoothstep(0.0, 0.1, ph) * (1.0 - ph);
          vC = mix(vec3(1.0, 0.85, 0.95), uTint, aSeed.y);
        }`,
      fragmentShader: `varying float vA; varying vec3 vC; void main(){ float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vC * vA * smoothstep(0.5, 0.0, d), 1.0); }`,
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
    });
    this.dust = new THREE.Points(g, m);
    this.dust.frustumCulled = false;
    this.stage.add(this.dust);
    this.materials.push(m);
  }
  buildEmbers() {
    const N = 1600, pos = new Float32Array(N * 3), seed = new Float32Array(N);
    for (let i = 0; i < N; i++) { pos[i * 3] = (Math.random() - 0.5) * 420; pos[i * 3 + 1] = Math.random() * 170; pos[i * 3 + 2] = -160 + Math.random() * 220; seed[i] = Math.random(); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const pm = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uScale: { value: 1 }, uPR: { value: 1 }, uI: { value: 0.5 } },
      vertexShader: `attribute float aSeed; uniform float uTime, uScale, uI; varying float vA;
        void main(){ vec3 p = position; p.y = mod(p.y + uTime * (3.0 + aSeed * 9.0), 170.0) - 8.0; p.x += sin(uTime * 0.3 + aSeed * 40.0) * 5.0;
          vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv;
          gl_PointSize = max(1.5, (0.5 + aSeed) * uScale / -mv.z);
          vA = uI * (0.3 + 0.7 * aSeed) * smoothstep(-8.0, 20.0, p.y) * (1.0 - smoothstep(120.0, 160.0, p.y)); }`,
      fragmentShader: `varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vec3(1.0, 0.92, 0.85) * vA * smoothstep(0.5, 0.0, d), 1.0); }`,
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
    });
    this.embers = new THREE.Points(g, pm);
    this.embers.frustumCulled = false;
    this.stage.add(this.embers);
    this.materials.push(pm);
  }
  buildShards() {
    const N = 260;
    const m = new THREE.MeshStandardMaterial({ color: 0xe8e4dd, roughness: 0.5, flatShading: true, envMap: this.env, envMapIntensity: 0.4,
      emissive: new THREE.Color(0.25, 0.3, 0.9), emissiveIntensity: 0.25 });
    this.shardMesh = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(1, 0), m, N);
    this.shardMesh.frustumCulled = false;
    this.shards = Array.from({ length: N }, () => ({ life: 0, p: new THREE.Vector3(), v: new THREE.Vector3(), ax: new THREE.Vector3(1, 0, 0), a: 0, w: 0, s: 1 }));
    this.stage.add(this.shardMesh);
    this.hideShards();
  }
  // shockwaves: a ring that rolls out through space from its chest (both fists at once), flat and facing you
  buildWaves() {
    const m = () => new THREE.ShaderMaterial({
      uniforms: { uI: { value: 0 }, uColor: { value: new THREE.Color(0.8, 0.85, 1) } },
      vertexShader: VERT_UV,
      fragmentShader: `uniform float uI; uniform vec3 uColor; varying vec2 vUv;
        void main(){ float d = length(vUv - 0.5) * 2.0;
          float ring = exp(-abs(d - 0.96) * 70.0) + exp(-abs(d - 0.9) * 25.0) * 0.4 + smoothstep(0.96, 0.4, d) * 0.06;
          gl_FragColor = vec4(uColor * ring * uI * step(d, 1.0), 1.0); }`,
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
    this.waves = [0, 1, 2].map(() => {
      const flat = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m()), face = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m());
      flat.rotation.x = -Math.PI / 2;
      flat.visible = face.visible = false;
      flat.frustumCulled = face.frustumCulled = false;
      this.stage.add(flat, face);
      return { flat, face, t0: -10, power: 1 };
    });
    // the light that pours out of it when you tear its arms apart
    this.chestGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: 0xd8c8ff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
    this.stage.add(this.chestGlow);
  }
  // stars streaming past you: in camera space, so you are always inside the flow; speed and streaks follow the music
  buildFlow() {
    const N = 1100, L = 900, base = new Float32Array(N * 2 * 3), end = new Float32Array(N * 2), seed = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) {
      const a = Math.random() * 6.2831, r = 25 + Math.pow(Math.random(), 0.7) * 420, z = Math.random() * L, sd = Math.random();
      for (let k = 0; k < 2; k++) {
        base.set([Math.cos(a) * r, Math.sin(a) * r * 0.7, z], (i * 2 + k) * 3);
        end[i * 2 + k] = k; seed[i * 2 + k] = sd;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(base, 3));
    g.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: { uOff: { value: 0 }, uStreak: { value: 2 }, uI: { value: 0.5 }, uL: { value: L }, uSpread: { value: 0 }, uTint: this.U.uTint },
      vertexShader: `attribute float aEnd, aSeed; uniform float uOff, uStreak, uI, uL, uSpread; varying float vA;
        void main(){
          vec3 p = position;
          float sp = 0.6 + 0.8 * aSeed;
          p.z = -uL + mod(position.z + uOff * sp, uL);
          p.z -= aEnd * (uStreak * sp + 1.5);
          p.xy *= 1.0 + uSpread * (1.0 - aEnd * 0.3);
          vA = uI * (0.35 + 0.65 * aSeed) * smoothstep(-uL, -uL * 0.7, p.z) * smoothstep(0.0, -30.0, p.z) * (1.0 - aEnd * 0.85);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: `uniform vec3 uTint; varying float vA; void main(){ gl_FragColor = vec4(mix(vec3(1.0, 0.95, 0.98), uTint, 0.35) * vA, 1.0); }`,
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
    });
    this.flow = new THREE.LineSegments(g, m);
    this.flow.frustumCulled = false;
    this.flow.visible = false;
    this.flowOff = 0;
    this.scene.add(this.flow);
  }
  hideShards() {
    const z = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < this.shards.length; i++) { this.shards[i].life = 0; this.shardMesh.setMatrixAt(i, z); }
    this.shardMesh.instanceMatrix.needsUpdate = true;
  }
  /* ---------- entering / leaving ---------- */
  basis(w) {
    const C = new THREE.Vector3(...w.pos);
    const U = new THREE.Vector3(0, 1, 0).applyEuler(w.group.rotation).normalize();
    const F = new THREE.Vector3(1, 0, 0).applyEuler(w.group.rotation);
    F.addScaledVector(U, -F.dot(U)).normalize();
    const R = new THREE.Vector3().crossVectors(U, F);
    return { m: new THREE.Matrix4().makeBasis(R, U, F).setPosition(C) };
  }
  viewFor(w) {
    const { m } = this.basis(w);
    return { pos: new THREE.Vector3(0, 30, 260).applyMatrix4(m), target: new THREE.Vector3(0, 40, 0).applyMatrix4(m) };
  }
  async start(w) {
    this.stop();
    this.world = w; this.active = true;
    const { m } = this.basis(w);
    m.decompose(this.stage.position, this.stage.quaternion, this.stage.scale);
    this.stage.updateMatrixWorld(true);
    this.up = new THREE.Vector3(0, 1, 0).transformDirection(this.stage.matrixWorld);
    w.group.visible = false;
    this.stage.visible = true; this.flow.visible = true;
    document.body.classList.add('in-vj');
    this.cam = { dist: 160, h: 46, yaw: 0, y: 34, kick: 0, liftAt: -10, flingAt: -10 };
    this.shotState = null;
    this.kickAt = this.clapAt = this.snareAt = this.impactAt = this.stabAt = this.crashAt = this.kaleidoAt = this.fillAt = -10;
    this.bar = 0; this.section = 'intro'; this.beatN = 0; this.breakTarget = 0; this.shatter = 0; this.sil = 0;
    this.mode = 'show'; this.yoursShown = false; this.waitCam = false;
    this.body = { ...BODY0 }; this.fistLR = [0.2, 0.2];
    this.grip = [new THREE.Vector3(-14, 44, 24), new THREE.Vector3(14, 44, 24)];
    this.punch = [null, null]; this.lastPunch = [-10, -10]; this.sizeV = [0, 0]; this.prevSize = [0, 0]; this.hitStop = 0; this.punchAt = -10;
    this.lastKind = ['', '']; this.vy = [0, 0]; this.prevY = [0, 0]; this.fistSeen = [-10, -10]; this.prevSizeT = [0, 0];
    this.combo = 0; this.comboT = -10; this.stormUntil = this.shatterAt = this.warpUntil = this.novaAt = -10;
    this.spreadK = 0; this.od = 0; this.flowOff = 0;
    for (const wv of this.waves) wv.t0 = -10;
    this.post.cracks = [];
    this.U.uBreak.value = 0; this.hideShards();
    this.message('EMBER STAGE', 'live from the pillars of creation', 5000);
    const ctx = this.audio.ctx || (this.audio.ctx = new AudioContext());
    if (ctx.state === 'suspended') ctx.resume();
    if (!this.music || this.music.ctx !== ctx) this.music = new Music(ctx);
    this.music.shift = 0;
    this.music.variant = 'show';
    this.music.start();
    await this.loading;
  }

  stop() {
    if (this.music) this.music.stop();
    this.active = false;
    this.stage.visible = false;
    if (this.world) this.world.group.visible = true;
    this.world = null;
    this.camera.up.set(0, 1, 0);
    Object.keys(this.post).forEach((k) => { this.post[k] = 0; });
    this.post.cracks = [];
    if (this.flow) this.flow.visible = false;
    this.comboUi(0, true);
    document.body.classList.remove('in-vj');
    if (this.ui.root) this.ui.root.classList.remove('show');
  }
  clear() { if (this.active && this.world) this.start(this.world); }
  setHands(list, now) { this.hands = list; this.handsAt = now; }

  message(msg, sub = '', ms = 4000) {
    if (!this.ui.root) return;
    this.ui.msg.textContent = msg; this.ui.sub.textContent = sub;
    this.ui.root.classList.add('show');
    clearTimeout(this.msgTimer);
    if (ms) this.msgTimer = setTimeout(() => this.ui.root.classList.remove('show'), ms);
  }
  /* ---------- your fists ---------- */
  // [0] = your screen-left hand → the colossus's arm on the left of the screen (its right arm)
  // open hand: you steer the arm. A fist pushed toward the screen (the hand grows fast on camera): a punch.
  // A fist swung up fast: an uppercut. Both fists at once: a shockwave. Both hands open and far apart: you tear
  // its arms open and the cosmos pours out of it.
  updateFists(dt, T, now) {
    const fresh = now - this.handsAt < 300 ? [...this.hands].sort((a, b) => a.lm[0].x - b.lm[0].x) : [];
    const slot = fresh.length >= 2 ? [fresh[0], fresh[fresh.length - 1]] : fresh.length === 1 ? (fresh[0].lm[0].x < innerWidth / 2 ? [fresh[0], null] : [null, fresh[0]]) : [null, null];
    this.handsSeen = slot;
    for (let h = 0; h < 2; h++) {
      const sx = h === 0 ? -1 : 1, src = slot[h], g = this.grip[h];
      let base;
      if (src) {
        const c = src.lm[9];
        base = new THREE.Vector3((c.x / innerWidth - 0.5) * 120, 38 + (0.5 - c.y / innerHeight) * 84, 22);
        src.shape = src.iso ? shape(src.iso) : null;
        if (src.shape === 'fist') this.fistSeen[h] = T;        // a fist seen in the last quarter second counts (it flickers mid-punch)
        const size = Math.hypot(src.lm[9].x - src.lm[0].x, src.lm[9].y - src.lm[0].y) / innerHeight, y = c.y / innerHeight;
        const ddt = Math.max(1e-3, T - this.prevSizeT[h]);
        if (this.prevSize[h] > 0) {
          this.sizeV[h] = this.sizeV[h] * 0.65 + 0.35 * Math.log(size / this.prevSize[h]) / ddt;
          this.vy[h] = this.vy[h] * 0.6 + 0.4 * (y - this.prevY[h]) / ddt;
        }
        this.prevSize[h] = size; this.prevY[h] = y; this.prevSizeT[h] = T;
        const ready = T - this.fistSeen[h] < 0.25 && !this.punch[h] && T - this.lastPunch[h] > 0.45;
        if (ready && this.vy[h] < -2.4) this.startPunch(h, T, 'upper', -this.vy[h] / 3.5);
        else if (ready && this.sizeV[h] > 3.2) this.startPunch(h, T, 'jab', this.sizeV[h] / 5);
      } else {
        this.prevSize[h] = 0; this.sizeV[h] = 0; this.vy[h] = 0;
        base = this.idleFist(h, sx, T);
      }
      let target = base, fist = src ? (src.shape === 'fist' ? 1 : src.shape === 'open' ? 0.05 : 0.5) : 1;
      const pu = this.punch[h];
      if (pu) {
        const p = (T - pu.t0) / pu.dur;
        const e = p < PUNCH_HIT ? sm(0, PUNCH_HIT, p) : 1 - sm(PUNCH_HIT, 1, p);
        const to = pu.kind === 'upper' ? new THREE.Vector3(base.x * 0.4, 98, 34) : new THREE.Vector3(base.x * 0.35, 40, 80);
        target = base.clone().lerp(to, e);
        fist = 1;
        if (!pu.landed && p >= PUNCH_HIT) { pu.landed = true; this.land(h, pu); }
        if (p >= 1) this.punch[h] = null;
      }
      g.lerp(target, 1 - Math.exp(-dt * (pu ? 40 : 18)));
      this.fistLR[h] += (fist - this.fistLR[h]) * Math.min(1, dt * 14);
    }
    const spread = !!(slot[0] && slot[1] && slot[0].shape === 'open' && slot[1].shape === 'open' && slot[1].lm[9].x - slot[0].lm[9].x > innerWidth * 0.55);
    this.spreadK += ((spread ? 1 : 0) - this.spreadK) * Math.min(1, dt * (spread ? 2.5 : 1.5));
    this.music.aura(this.spreadK);
  }
  // an arm you are not holding plays to the beat on its own: a boxer's guard bouncing on each beat; in the drop the
  // two fists take turns jabbing, with an uppercut at the end of every other bar. Silent: only your punches sound.
  idleFist(h, sx, T) {
    const M = this.M, ib = (M.frac * 4) % 1, n = M.bar * 4 + M.beat, sec = M.section;
    const bounce = Math.exp(-ib * 6) * (sec === 'break' || sec === 'intro' ? 1 : 3);
    const guard = new THREE.Vector3(sx * 14 + Math.sin(T * 1.7 + h) * 1.2, 44 - bounce + Math.sin(T * 2.3 + h * 2), 24);
    if (sec !== 'drop') return guard;
    const mine = n % 2 === h, out = mine ? Math.sin(Math.min(1, ib * 2.5) * Math.PI) : 0;
    const upper = mine && M.beat === 3 && M.bar % 2 === 1;
    return guard.lerp(upper ? new THREE.Vector3(sx * 9, 72, 34) : new THREE.Vector3(sx * 7, 45, 54), out * 0.85);
  }
  startPunch(h, T, kind, power) {
    // both fists within 0.15 s of each other: a double punch → shockwave
    const dbl = kind === 'jab' && this.lastKind[1 - h] === 'jab' && T - this.lastPunch[1 - h] < 0.15;
    this.punch[h] = { t0: T, power: Math.min(1.4, Math.max(0.7, power)), landed: false, kind, double: dbl, dur: kind === 'upper' ? UPPER_S : PUNCH_S };
    this.lastPunch[h] = T; this.lastKind[h] = kind;
  }

  // a punch lands: the screen cracks where its fist is, time stops for a blink, the stone rings
  land(h, pu) {
    const side = h === 0 ? 'R' : 'L', T = performance.now() / 1000, power = pu.power, pan = h === 0 ? -0.5 : 0.5;
    const fist = this.B[side + 'Hand'].getWorldPosition(new THREE.Vector3()).project(this.camera);
    const cr = this.post.cracks;
    cr.unshift({ x: fist.x * 0.5 + 0.5, y: fist.y * 0.5 + 0.5, s: Math.min(1.3, 0.8 + 0.4 * power), seed: Math.random() * 100 });
    if (cr.length > 4) cr.pop();
    this.post.flash = Math.max(this.post.flash, 0.12 * power);
    this.hitStop = T + 0.09 * power;
    this.punchAt = T; this.punchPow = power;
    this.cam.kick = 1;
    if (pu.kind === 'upper') {
      this.music.upper(power, pan);
      this.cam.liftAt = T;
      this.burst(40 + 25 * power, 0.9 * power, [side + 'ForeArm', side + 'Hand'], new THREE.Vector3(0, 70 * power, 15));
    } else {
      this.music.punch(power, pan);
      this.burst(30 + 25 * power, 0.9 * power, [side + 'ForeArm', side + 'Hand'], new THREE.Vector3(0, 0, 55 * power));
    }
    if (pu.double) this.shock(power);
    this.addCombo(T);
  }
  // a ring of force rolling out through space
  shock(power) {
    const T = performance.now() / 1000;
    const w = this.waves.reduce((a, b) => (a.t0 < b.t0 ? a : b));
    w.t0 = T; w.power = power;
    this.cam.kick = 1.6;
    this.music.boom(power);
    this.burst(70, 1.2);
  }
  addCombo(T) {
    if (T - this.comboT > COMBO_GAP) this.combo = 0;
    this.combo++; this.comboT = T;
    this.music.comboTick(this.combo);
    const k = this.combo % 12;
    if (k === 4) {                                    // a storm of lasers
      this.stormUntil = T + 6.5;
      this.music.storm();
    } else if (k === 8) {                             // the screen shatters and falls away: you break through into warp
      this.shatterAt = T; this.warpUntil = T + 9;
      this.hitStop = T + 0.16;
      this.music.shatter();
    } else if (k === 0) {                             // it bursts open from inside
      this.novaAt = T; this.cam.flingAt = T;
      this.hitStop = T + 0.25;
      this.post.flash = 0.8;
      this.burst(260, 1.7);
      this.music.supernova();
    }
    if (TIERS[k] !== undefined) this.message(TIERS[k], `${this.combo} hit combo`, 2600);
  }
  // the combo counter on the right: the count, the time left to keep it, what the next tier unleashes
  comboUi(T, off) {
    const u = this.ui;
    if (!u.combo) return;
    const left = off ? 0 : 1 - (T - this.comboT) / COMBO_GAP, on = this.combo > 0 && left > 0;
    u.combo.classList.toggle('show', on);
    if (!on) return;
    const n = '×' + this.combo;
    if (u.comboN.textContent !== n) {
      u.comboN.textContent = n;
      const k = this.combo % 12, next = k < 4 ? 4 : k < 8 ? 8 : 12;
      u.comboHint.textContent = `${next - k} more → ${TIERS[next % 12]}`;
      u.combo.classList.remove('pop'); void u.combo.offsetWidth; u.combo.classList.add('pop');
    }
    u.comboBar.style.transform = `scaleX(${left.toFixed(3)})`;
  }

  /* ---------- shards ---------- */
  burst(n, power, from, push) {
    if (!this.model) return;
    const keys = from || ['Spine1', 'Spine2', 'Neck', 'LArm', 'RArm', 'LForeArm', 'RForeArm', 'Head'];
    const anchors = keys.map((k) => this.B[k]).filter(Boolean);
    const c = from ? this.stage.worldToLocal(this.B.Spine2.getWorldPosition(new THREE.Vector3())) : new THREE.Vector3(0, 29, 0);
    let k = 0;
    for (const s of this.shards) {
      if (s.life > 0) continue;
      if (k++ >= n) break;
      anchors[Math.floor(Math.random() * anchors.length)].getWorldPosition(s.p);
      this.stage.worldToLocal(s.p);
      s.p.add(new THREE.Vector3((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10, Math.random() * 6));
      s.v.copy(s.p).sub(c).normalize().multiplyScalar((18 + Math.random() * 40) * power).add(new THREE.Vector3(0, 6, 10 * Math.random()));
      if (push) s.v.add(push);
      s.ax.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      s.a = 0; s.w = (Math.random() - 0.5) * 6; s.s = 0.8 + Math.random() * 2.4; s.life = 4 + Math.random() * 3;
    }
  }
  updateShards(dt) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
    let any = false;
    for (let i = 0; i < this.shards.length; i++) {
      const s = this.shards[i];
      if (s.life <= 0) continue;
      any = true; s.life -= dt;
      s.p.addScaledVector(s.v, dt); s.v.multiplyScalar(Math.exp(-dt * 0.7)); s.a += s.w * dt;
      q.setFromAxisAngle(s.ax, s.a);
      sc.setScalar(s.life <= 0 ? 0 : s.s * Math.min(1, s.life / 1.5));
      this.shardMesh.setMatrixAt(i, m.compose(s.p, q, sc));
    }
    if (any) this.shardMesh.instanceMatrix.needsUpdate = true;
  }
  /* ---------- posing the colossus ---------- */
  aim(bone, child, dir) {
    const d = this._d || (this._d = new THREE.Vector3()), a = this._a || (this._a = new THREE.Vector3()), b = this._b || (this._b = new THREE.Vector3());
    const q = this._q || (this._q = new THREE.Quaternion()), qw = this._qw || (this._qw = new THREE.Quaternion()), qp = this._qp || (this._qp = new THREE.Quaternion());
    d.copy(dir).normalize().transformDirection(this.stage.matrixWorld);
    bone.getWorldPosition(a); child.getWorldPosition(b);
    b.sub(a).normalize();
    q.setFromUnitVectors(b, d);
    bone.getWorldQuaternion(qw);
    bone.parent.getWorldQuaternion(qp);
    bone.quaternion.copy(qp.invert().multiply(q.multiply(qw)));
    bone.updateMatrixWorld(true);
  }
  ikDirs(side, wristT) {
    const S = this.stage.worldToLocal(this.B[side + 'Arm'].getWorldPosition(new THREE.Vector3()));
    const a = this.armA, b = this.armB, sx = side === 'L' ? 1 : -1;
    const toT = wristT.clone().sub(S);
    const d = Math.min(a + b - 0.01, Math.max(Math.abs(a - b) + 0.01, toT.length()));
    const u = toT.normalize();
    const v = new THREE.Vector3(sx, -0.7, -0.2); v.addScaledVector(u, -v.dot(u)).normalize();
    const cosA = (a * a + d * d - b * b) / (2 * a * d), sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    const E = S.clone().addScaledVector(u, a * cosA).addScaledVector(v, a * sinA);
    const W = S.clone().addScaledVector(u, d);
    return [E.clone().sub(S).normalize(), W.sub(E).normalize()];
  }
  poseColossus(dt, dirs, body, fists, nod, rate) {
    const B = this.B, k = 1 - Math.exp(-dt * rate);
    for (const key in this.body) this.body[key] += (body[key] - this.body[key]) * k;
    const b = this.body, breath = Math.sin(performance.now() / 1000 * 1.3) * 0.015;
    for (const [bone, q0] of this.rest) bone.quaternion.copy(q0);
    B.Spine.rotateX(b.be * 0.35 + breath); B.Spine1.rotateX(b.be * 0.35); B.Spine2.rotateX(b.be * 0.3);
    B.Spine1.rotateY(b.tw * 0.5); B.Spine2.rotateY(b.tw * 0.5);
    B.Spine.rotateZ(b.ti * 0.5); B.Spine1.rotateZ(b.ti * 0.5);
    B.Neck.rotateY(b.hy * 0.4); B.Head.rotateY(b.hy * 0.6);
    B.Neck.rotateX(nod * 0.5); B.Head.rotateX(b.hp + nod); B.Head.rotateZ(b.hr);
    this.model.updateMatrixWorld(true);
    for (let i = 0; i < 4; i++) this.cur[i].lerp(dirs[i], k).normalize();
    this.aim(B.LArm, B.LForeArm, this.cur[0]);
    this.aim(B.LForeArm, B.LHand, this.cur[1]);
    this.aim(B.RArm, B.RForeArm, this.cur[2]);
    this.aim(B.RForeArm, B.RHand, this.cur[3]);
    // fists: [colossus's right (screen-left), left]
    for (const f of this.fingers) {
      const v = f.side === 'Left' ? fists[1] : fists[0];
      f.b.quaternion.copy(f.q0); f.b.rotateZ((f.side === 'Left' ? -1 : 1) * v * 1.3);
    }
  }

  // the show's moves: which pose now, and how fast to get there (snapping on the beat in the drop)
  choreo(M) {
    const b = M.bar, beat = M.beat, inBeat = (M.frac * 4) % 1;
    switch (M.section) {
      case 'intro': return { name: M.k < 0.5 ? 'bow' : M.k < 0.85 ? 'rest' : 'skyward', rate: 1.5 };
      case 'groove': return { name: ['think', 'chest', 'point', 'guard'][Math.floor(b / 2) % 4], rate: 5 };
      case 'build': {
        if (M.silent) return { name: 'raise', rate: 30 };
        if (M.rem <= 2) return { name: beat % 2 ? 'slam' : 'raise', rate: 16 };
        if (M.k > 0.5) return { name: beat % 2 ? 'cross' : 'roar', rate: 6 + 8 * M.k };
        // the first half: guarding, coiling, charging; a new pose every two beats, then every beat
        const n = b * 4 + beat, seq = ['cross', 'guard', 'bow', 'guard-'];
        return { name: seq[(M.k < 0.25 ? Math.floor(n / 2) : n) % 4], rate: 4 + 8 * M.k };
      }
      case 'drop': {
        const i = b >= 64 ? b - 64 : b - 32;
        if (i === 0 && beat < 2) return { name: beat === 0 ? 'spread' : 'roar', rate: 26 };
        const combo = COMBOS[(i + (b >= 64 ? 3 : 0)) % COMBOS.length];
        return { name: combo[beat], rate: inBeat < 0.18 ? 24 : 5 };
      }
      case 'break': return { name: ['hug', 'hug', 'think', 'think', 'skyward', 'skyward', 'lean', 'lean-'][b % 8], rate: 1.8 };
      default: return { name: 'rest', rate: 3 };
    }
  }

  /* ---------- every frame ---------- */
  update(dtReal, now) {
    if (!this.active || !this.music) return;
    const T = now / 1000, ctx = this.music.ctx;
    const dt = dtReal * (T < this.hitStop ? 0.06 : 1);       // a hit freezes the picture for a blink (not the music)
    this.U.uTime.value = T;
    for (const p of this.pillars) p.material.uniforms.uTime.value = T;
    this.halo.material.uniforms.uTime.value = T;
    this.hazeMat.uniforms.uTime.value = T;
    this.dust.material.uniforms.uTime.value = T;

    const ev = this.music.events;
    while (ev.length && ev[0].t <= ctx.currentTime) {
      const e = ev.shift();
      if (e.type === 'kick') { this.kickAt = T; this.kickV = e.v || 1; }
      else if (e.type === 'clap') this.clapAt = T;
      else if (e.type === 'snare') { this.snareAt = T; this.snareV = e.v; }
      else if (e.type === 'fill') { this.fillAt = T; this.snareAt = T; this.snareV = 0.6; }
      else if (e.type === 'stab') this.stabAt = T;
      else if (e.type === 'crash') { this.crashAt = T; this.burst(25, 0.6); }
      else if (e.type === 'impact') { this.impactAt = T; this.kaleidoAt = T; this.burst(160, 1.2); this.shatter = 1; }
      else if (e.type === 'beat') this.beatN++;
      else if (e.type === 'bar') this.onBar(e.bar, e.section);
    }
    const env = (at, k) => Math.exp(-Math.max(0, T - at) * k);
    const kick = env(this.kickAt, 9) * (this.kickV || 1), clap = env(this.clapAt, 12), snare = env(this.snareAt, 18) * (this.snareV || 0);
    const stab = env(this.stabAt, 10), impact = env(this.impactAt, 1.4), crash = env(this.crashAt, 3), fill = env(this.fillAt, 8);
    const hit = env(this.punchAt, 5) * (this.punchPow || 0);
    const M = this.music.now(), sec = M.section, drop = sec === 'drop', build = sec === 'build' ? M.k : 0;
    this.sil += ((M.silent ? 1 : 0) - this.sil) * Math.min(1, dtReal * (M.silent ? 25 : 6));
    const lit = 1 - 0.93 * this.sil;
    const swell = sec === 'build' && M.rem === 1 ? sm(0.75, 1, M.frac) : 0;
    const yours = this.mode === 'yours';
    const dropI = drop ? (M.bar >= 64 ? M.bar - 64 : M.bar - 32) : -1, inBeat = (M.frac * 4) % 1;
    // what your combos unleash: each lasts seconds, fading in and out
    const span = (until, len, fin, fout) => (T < until && T > until - len ? Math.min(1, (T - (until - len)) / fin, (until - T) / fout) : 0);
    const storm = span(this.stormUntil, 6.5, 0.2, 1.5), warp = span(this.warpUntil, 9, 0.8, 3);
    const nova = env(this.novaAt, 0.45) * (T >= this.novaAt ? 1 : 0), shatterP = T - this.shatterAt < 1.9 ? (T - this.shatterAt) / 1.9 : 0;
    // a drop while it's yours: everything stays at full tilt for the whole drop, not just a hit
    this.od += ((yours && drop ? 1 : 0) - this.od) * Math.min(1, dtReal * 1.5);
    const od = this.od, s16 = Math.floor(M.frac * 16);
    if (!yours) this.spreadK *= Math.exp(-dtReal * 2);
    const spread = this.spreadK;

    if (this.model) {
      if (yours) {
        this.M = M;
        this.updateFists(dt, T, now);
        const dirs = [...this.ikDirs('L', this.grip[1]), ...this.ikDirs('R', this.grip[0])];
        // the body follows the fists: it turns into a punch, leans toward the higher hand, looks between them
        const pl = this.punch[1] ? 1 : 0, pr = this.punch[0] ? 1 : 0;
        const body = { ...BODY0, tw: (pr - pl) * 0.35, ti: (this.grip[0].y - this.grip[1].y) * 0.004,
          hy: (this.grip[0].x + this.grip[1].x) * 0.004, hp: -0.06 - spread * 0.3, be: (pl || pr) ? 0.12 : -spread * 0.12 };
        // it keeps its own groove whatever you do: swaying every two beats, nodding and bobbing on the kick
        const g = drop ? 1 : sec === 'break' ? 0.45 : 0.7, sway = this.sway(M);
        body.tw += sway * 0.1 * g; body.ti += sway * 0.05 * g; body.hy += sway * 0.08 * g;
        body.hp += kick * 0.16 * g; body.be += kick * 0.06 * g;
        this.poseColossus(dt, dirs, body, [this.fistLR[0], this.fistLR[1]], kick * (drop ? 0.05 : 0.02), 22);
      } else {
        const c = this.choreo(M), p = pose(c.name);
        if (sec === 'build' && !M.silent) for (const d of p.dirs) d.add(new THREE.Vector3((Math.random() - 0.5), (Math.random() - 0.5), 0).multiplyScalar(0.06 * build)).normalize();
        const fist = drop || sec === 'build' ? 1 : p.fist;
        const nod = (drop ? kick * 0.1 : sec === 'groove' || sec === 'build' ? kick * 0.06 : 0) + fill * 0.08;
        this.poseColossus(dt, p.dirs, p.body, [fist, fist], nod, c.rate);
      }
    }
    this.comboUi(T);
    // where it stands: in the show it moves on the beat; when it's yours it comes back to the middle
    const sw = this.sway(M);
    const mv = yours ? { x: sw * (drop ? 4 : 2.5), y: drop ? 4 * 4 * inBeat * (1 - inBeat) : sec === 'break' ? Math.sin(T * 0.6) * 2 : -1 * Math.exp(-inBeat * 8),
      z: 0, ry: sw * 0.07, rate: drop ? 14 : 6 } : this.moveOf(M, T, dropI, inBeat);
    const mk = 1 - Math.exp(-dt * mv.rate);
    this.moveP.lerp(new THREE.Vector3(mv.x, mv.y, mv.z), mk);
    this.moveRy += (mv.ry - this.moveRy) * mk;
    const spin = !yours && T - this.fillAt < 0.55 ? 6.2832 * sm(0, 0.55, T - this.fillAt) : 0;   // a fill: one full turn
    if (this.model) {
      this.model.position.copy(this.model0.pos).add(this.moveP);
      this.model.rotation.y = this.model0.ry + this.moveRy + spin;
    }
    this.dust.position.copy(this.moveP);

    // shell
    this.shatter *= Math.exp(-dt * 0.5);
    const baseBreak = drop ? 0.16 : sec === 'break' ? 0.03 : 0;
    this.breakTarget += (baseBreak - this.breakTarget) * Math.min(1, dt * 0.6);
    this.U.uBreak.value = this.breakTarget + this.shatter * 0.2 + spread * 0.28 + nova * 0.45;
    const crackBase = { intro: 0.15 + 0.5 * M.k, groove: 0.6, build: 0.7 + 1.5 * build, drop: 1.0, break: 0.5 }[sec] || 0.5;
    this.U.uCrack.value = (crackBase + kick * (drop ? 1.4 : 0.6) + snare * 1.2 + impact * 3) * (M.silent ? 1.5 : 1) + swell * 3 + hit * 1.5
      + spread * 2.5 + nova * 6 + storm * kick * 1.5;
    const tint = warp > 0.3 ? [0.4, 1, 0.85] : drop ? [1, 0.4, 0.85] : sec === 'break' ? [1, 0.72, 0.35] : [0.3, 0.8, 1];
    this.U.uTint.value.lerp(new THREE.Color(...tint), Math.min(1, dt * 1.5));
    // the nebula inside breathes with the music; the atmosphere takes the colour of the light on it
    this.U.uGlow.value = (0.45 + (drop ? kick * 0.7 : kick * 0.25) + build * 0.5 + impact * 1.5 + hit * 0.7 + spread * 1.2 + nova * 2 + storm * 0.4) * (0.25 + 0.75 * lit) + swell;
    this.U.uRimI.value = (0.8 + (drop ? kick * 1.0 : kick * 0.3) + build * 0.7 + storm * 0.8 + hit * 0.6 + spread * 0.8) * (0.2 + 0.8 * lit);
    this.U.uRim.value.lerp(this.pillars[this.beatN % this.pillars.length].material.uniforms.uColor.value.clone().lerp(this.U.uTint.value, 0.35), Math.min(1, dt * 2));
    if (this.jointMat) this.jointMat.emissiveIntensity = 0.03 + kick * (drop ? 0.5 : 0.15) + impact + hit + this.sil * 0.3 + spread * 0.6 + nova;

    // lights
    const strobe = drop && (this.beatN % 2 === 0) ? kick : 0;
    this.key.intensity = ((sec === 'intro' ? 0.4 + 1.2 * M.k : 1.7) + strobe * 2.5 + impact * 4 + hit * 0.8) * lit;
    this.rimL.intensity = (0.8 + (drop ? 2.2 * kick : 0.6) + build * 2.5 + fill * 2 + storm * 1.5) * lit;
    this.rimR.intensity = (0.8 + (drop ? 2.2 * clap + 0.6 : 0.6) + build * 2.5 + fill * 2 + storm * 1.5) * lit;
    this.top.intensity = hit * 0.8 + spread * 1.5;
    this.hemi.intensity = 0.25 * lit;
    // starlight shafts: sway, flare on the beat in the drop, strobe on 16ths in a storm
    this.aimBeams(T, storm + warp * 0.5);
    this.pillars.forEach((p, i) => {
      const on = (this.beatN % 6) === i;
      const st = storm * ((s16 + i) % 3 === 0 ? 1.4 : 0.1);
      const I = ((sec === 'intro' ? 0.25 + 0.3 * M.k : 0.5) + build * 0.8 + (drop ? (on ? 1.4 * kick : 0) + 0.3 : kick * 0.2) + impact * 1.5 + fill * 0.6 + hit * 0.3 + st + od * 0.25 + spread * 0.4) * lit;
      p.material.uniforms.uI.value = I;
      p.material.uniforms.uColor.value.lerp(new THREE.Color(...(warp > 0.3 ? [0.6, 1, 0.9] : drop ? [1, 0.75, 0.95] : sec === 'break' ? [1, 0.8, 0.55] : [0.7, 0.85, 1])), dt);
      const star = p.userData.star;
      star.material.opacity = Math.min(1, 0.45 + I * 0.5);
      star.material.color.copy(p.material.uniforms.uColor.value);
    });
    // lasers from the emitter stars
    const laserI = (drop ? 0.3 + stab * 0.9 + fill * 0.6 : sec === 'build' ? build * 0.35 + snare * 0.5 : sec === 'groove' ? 0.1 : 0) * lit + hit * 0.25 + storm * 1.1 + od * 0.15 + nova * 0.6;
    const pattern = Math.floor(this.bar / 2) % 3, tv = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
    this.lasers.forEach((l, i) => {
      l.visible = laserI > 0.01;
      if (!l.visible) return;
      const { e, j } = l.userData, u = j / 5 - 0.5, E = this.emitters[e];
      let X, Yt;
      if (storm > 0.01) { X = Math.sin(T * 3.2 + i * 0.7) * 520; Yt = 60 + Math.cos(T * 2.6 + i * 1.1) * 260; }
      else if (sec === 'build') { X = u * 900 * (1 - build * 0.85) + (e - 1) * 80; Yt = 40 + u * 140 * (1 - build); }
      else if (pattern === 0) { X = u * 1100 + (e - 1) * 160; Yt = 110 - Math.abs(u) * 120 + e * 40; }
      else if (pattern === 1) { X = Math.sin(T * 1.4 + i * 0.45) * 500; Yt = 80 + Math.cos(T * 1.1 + i) * 180; }
      else { X = (i % 2 ? 1 : -1) * (260 + 160 * Math.sin(T * 2.2)); Yt = 50 + 100 * Math.sin(T * 1.7 + i); }
      tv.set(X, Yt, 230).sub(E).normalize();
      l.quaternion.setFromUnitVectors(Y, tv);
      const m = l.material.uniforms;
      m.uI.value = laserI * (pattern === 2 && drop && storm < 0.01 ? (this.beatN % 2 === i % 2 ? 1 : 0.15) : 1);
      if (!l.userData.c0) l.userData.c0 = m.uColor.value.clone();
      if (storm > 0.01) m.uColor.value.setHSL((T * 0.6 + i * 0.07) % 1, 0.9, 0.62);
      else m.uColor.value.lerp(l.userData.c0, Math.min(1, dt * 3));
    });
    this.emitterStars.forEach((s) => { s.material.opacity = Math.min(1, laserI * 1.2); });
    this.halo.material.uniforms.uI.value = ((sec === 'intro' ? 0.15 + 0.35 * M.k : 0.4) + build * 0.6 + impact * 1.5 + hit * 0.3 + storm * 0.4 + nova * 1.5 + spread * 0.3) * lit;
    this.halo.material.uniforms.uKick.value = kick * (drop ? 0.6 : 0.2) * lit;
    this.halo.material.uniforms.uColor.value.lerp(new THREE.Color(...(warp > 0.3 ? [0.6, 1, 0.9] : drop ? [1, 0.7, 0.9] : sec === 'break' ? [1, 0.8, 0.5] : [0.8, 0.9, 1])), dt);
    this.halo.scale.setScalar(7 * (1 + kick * (drop ? 0.025 : 0.01) + impact * 0.08 + hit * 0.05 + nova * 0.35));
    this.hazeMat.uniforms.uI.value = (0.4 + kick * (drop ? 0.5 : 0.15) + impact + spread * 0.5) * lit;
    this.embers.material.uniforms.uI.value = (0.35 + kick * 0.6 + build) * lit;
    const du = this.dust.material.uniforms;
    du.uI.value = (0.55 + kick * 0.4 + build * 0.5 + spread + nova * 2) * lit;
    du.uPush.value = impact * 2 + nova * 3 + spread;
    // the haze always faces you
    const faceQ = this.stage.quaternion.clone().invert().multiply(this.camera.quaternion);
    for (const q of this.haze) q.quaternion.copy(faceQ);
    // the light pouring out of its chest
    if (this.model) this.chestGlow.position.copy(this.stage.worldToLocal(this.B.Spine2.getWorldPosition(new THREE.Vector3())));
    this.chestGlow.scale.setScalar(30 + 170 * spread + 380 * nova);
    this.chestGlow.material.opacity = Math.min(1, spread * 0.9 + nova);
    // shockwaves
    for (const w of this.waves) {
      const t = T - w.t0, on = t >= 0 && t < 3.5;
      w.flat.visible = w.face.visible = on;
      if (!on) continue;
      const r = 8 + 1100 * (1 - Math.exp(-t * 1.3)), I = w.power * 1.2 * Math.exp(-t * 1.1);
      w.flat.position.set(this.moveP.x, 30 + this.moveP.y, this.moveP.z); w.flat.scale.setScalar(r);
      w.face.position.copy(this.chestGlow.position); w.face.scale.setScalar(r * 0.6); w.face.quaternion.copy(faceQ);
      w.flat.material.uniforms.uI.value = I; w.face.material.uniforms.uI.value = I * 0.7;
    }
    this.updateShards(dt);

    // screen
    this.post.flash = Math.max(this.post.flash * Math.exp(-dtReal * 6), impact > 0.97 ? 1 : 0, strobe * 0.1, crash * 0.25);
    this.post.glitch = (drop ? clap * 0.5 : 0) + snare * build * 0.6 + impact * 0.8 + swell * 0.6 + hit * 0.45 + fill * 0.3 + storm * clap * 0.4 + (shatterP > 0 ? 0.3 : 0);
    this.post.bloom = (drop ? kick * 0.2 : kick * 0.08) + impact * 0.7 + build * 0.15 + hit * 0.1 + nova * 0.6 + spread * 0.2 + storm * 0.12;
    // the first two bars of a drop are the climax: the camera blasts back and spins, the screen folds into a
    // kaleidoscope on every beat, motion leaves trails
    const climax = drop && dropI < 2 && !yours;
    this.post.trail = climax ? 0.72 : (yours && drop) || storm > 0 || warp > 0 ? 0.62 : drop ? (impact > 0.6 ? 0 : 0.55) : sec === 'build' ? build * 0.45 : 0;
    const kal = (T - this.kaleidoAt < 0.5) || (climax && dropI === 0 && inBeat < 0.45) ? 1 : 0;
    this.post.kaleido = Math.max(kal, storm * (inBeat < 0.5 ? 0.55 : 0.12));
    this.post.shatter = shatterP;
    this.post.hue = warp;
    const cr = this.post.cracks;
    for (const c of cr) c.s *= Math.exp(-dtReal * 0.22);           // cracked glass lingers, fading over seconds
    while (cr.length && cr[cr.length - 1].s < 0.03) cr.pop();

    // camera
    const C = this.cam;
    C.kick *= Math.exp(-dtReal * 5);
    const shake = (kick * (drop ? 0.9 : 0.25) + snare * build * 0.8 + impact * 3 + fill * 0.8) * lit + C.kick * 4 + nova * 3 + storm * kick;
    let pos, look, roll = 0;
    if (yours) {
      // holding the colossus: it stays centred so your control reads, but the camera lives with the music;
      // a drop's first two bars pull back and swing round, the rest of the drop sways and breathes
      let tdist = 80 + od * 12 * Math.sin(T * 0.5) + warp * 30 + storm * 10;
      let tyaw = Math.sin(T * 0.15) * 0.09 + od * Math.sin(T * 0.33) * 0.32;
      if (drop && dropI < 2) { const k = Math.sin(Math.min(1, (dropI + M.frac) / 2) * Math.PI); tdist += 80 * k; tyaw += 0.9 * k; }
      const s = 1 - Math.exp(-dtReal * 1.4);
      C.dist += (tdist - C.dist) * s; C.h += (28 + od * 6 - C.h) * s; C.yaw += (tyaw - C.yaw) * s; C.y += (38 - C.y) * s;
      // supernova: flung far back and once round the colossus, then home
      const fl = T - C.flingAt, f = fl < 0.6 ? sm(0, 0.6, fl) : 1 - sm(0.6, 6, fl), yaw = C.yaw + (fl < 6 ? 6.2832 * sm(0, 6, fl) : 0);
      // uppercut: knocked up into the air, then falling back
      const lt = T - C.liftAt, lf = lt < 0.3 ? sm(0, 0.3, lt) : 1 - sm(0.3, 1.8, lt);
      const d = C.dist + C.kick * 14 + 230 * f;
      pos = [Math.sin(yaw) * d, C.h + 70 * lf + 60 * f, Math.cos(yaw) * d];
      look = [0, C.y + 22 * lf, 0];
      roll = od * 0.06 * Math.sin(T * 0.7) + storm * 0.1 * Math.sin(T * 2) + 0.12 * lf + 0.2 * f * Math.sin(fl * 2);
    } else {
      const shot = this.shot(M, T, impact);
      pos = shot.pos; look = shot.look; roll = shot.roll || 0;
      look = [look[0] + this.moveP.x * 0.7, look[1] + this.moveP.y * 0.6, look[2] + this.moveP.z * 0.5];   // follow it as it moves
    }
    const camLocal = new THREE.Vector3(pos[0] + (Math.random() - 0.5) * shake, pos[1] + (Math.random() - 0.5) * shake, pos[2]);
    const at = this.stage.localToWorld(new THREE.Vector3(...look));
    this.camera.position.copy(this.stage.localToWorld(camLocal));
    this.camera.up.copy(this.up).applyAxisAngle(at.clone().sub(this.camera.position).normalize(), roll);
    this.camera.lookAt(at);

    // stars streaming past: they drift, rush during the build, freeze in the silence, explode at the drop
    let fs = { intro: 12 + 20 * M.k, groove: 35, build: 40 + 650 * build * build, drop: 150, break: 18 }[sec] ?? 20;
    if (M.silent) fs = 0;
    fs += impact * 1600 + warp * 1100 + nova * 1400 + hit * 120 + od * 90 + storm * 200;
    this.flowOff += fs * dt;
    const fu = this.flow.material.uniforms;
    fu.uOff.value = this.flowOff;
    fu.uStreak.value = Math.min(420, fs * 0.13);
    fu.uI.value = (0.4 + build * 0.5 + (drop ? 0.25 : 0) + warp * 0.6 + nova) * (M.silent ? 0.8 : 1);
    fu.uSpread.value = impact * 0.6 + nova * 0.8;
    this.flow.position.copy(this.camera.position);
    this.flow.quaternion.copy(this.camera.quaternion);
  }

  // the show's footwork: where the colossus is (stage units) and how fast it gets there
  // a left-right swing over two beats, -1..1
  sway(M) { return Math.sin((M.bar * 4 + M.beat + (M.frac * 4) % 1) * Math.PI / 2); }
  moveOf(M, T, dropI, inBeat) {
    const sec = M.section, b = M.bar, sin = Math.sin;
    const hop = (h) => h * 4 * inBeat * (1 - inBeat);            // a jump between two beats, landing on the next kick
    switch (sec) {
      case 'intro': return { x: sin(T * 0.3) * 4, y: 2 + sin(T * 0.5) * 2, z: 0, ry: sin(T * 0.2) * 0.25, rate: 2 };
      case 'groove': {
        // a side-step every bar, landing on the downbeat, with a small dip on each kick
        const lanes = [-18, 18, -10, 10], x = lanes[b % 4];
        return { x, y: -1.5 * Math.exp(-inBeat * 8), z: 0, ry: -x * 0.012, rate: M.beat === 0 ? 10 : 4 };
      }
      case 'build': {
        // back to the middle and rising as the tension builds; hanging high in the silence
        if (M.silent) return { x: 0, y: 20, z: 0, ry: 0, rate: 4 };
        // a step to one side every two bars (narrowing as it rises), a dip on each kick, a slow sway
        const side = Math.floor(b / 2) % 2 ? 7 : -7;
        return { x: side * (1 - M.k) + sin(T * 7) * 0.6 * M.k, y: 4 + 12 * M.k * M.k - 1.2 * Math.exp(-inBeat * 8), z: -6 * M.k,
          ry: -side * 0.012 * (1 - M.k) + sin(T * 0.8) * 0.12, rate: 3 + 5 * M.k };
      }
      case 'drop': {
        // the first downbeat: slammed down from on high
        if (dropI === 0 && M.beat === 0) return { x: 0, y: 20 * (1 - sm(0, 0.12, M.frac * 4)), z: 0, ry: 0, rate: 40 };
        const lanes = [0, -16, 16, -8, 8, 0, 14, -14], x = lanes[dropI % lanes.length];
        // the broken-beat drop: lunges at the camera on the off-beats
        const z = b >= 64 && M.beat % 2 === 1 ? 22 * sin(inBeat * Math.PI) : 0;
        return { x, y: hop(M.beat === 0 ? 9 : 5), z, ry: -x * 0.01, rate: 14 };
      }
      case 'break': return { x: sin(T * 0.25) * 10, y: 3 + sin(T * 0.6) * 2.5, z: 0, ry: sin(T * 0.18) * 0.5, rate: 1.5 };
      default: return { x: 0, y: 0, z: 0, ry: 0, rate: 3 };
    }
  }

  // the show's camera: a shot per phrase, hard cuts between them like a live VJ
  shot(M, T, impact) {
    const S = this.shotState || (this.shotState = { id: null, t0: T, n: 0 });
    const sec = M.section, dropI = sec === 'drop' ? (M.bar >= 64 ? M.bar - 64 : M.bar - 32) : -1;
    let id;
    if (sec === 'drop') id = dropI < 2 ? 'climax' : 'drop' + Math.floor(dropI / 2);
    else if (sec === 'build') id = M.silent ? 'silence' : 'build' + Math.floor((M.k * (M.bar >= 56 ? 8 : 16)) / 4);
    else if (sec === 'groove') id = 'groove' + Math.floor(M.bar / 4);
    else id = sec;
    if (id !== S.id) { S.id = id; S.t0 = T; S.n++; S.phase = Math.random() * 6.28; }
    const t = T - S.t0, n = S.n, sin = Math.sin, cos = Math.cos;
    const orbit = (r, h, speed) => { const a = S.phase + t * speed; return { pos: [sin(a) * r, h, cos(a) * r], look: [0, 38, 0] }; };
    const SHOTS = [
      () => ({ pos: [0, 6, 70 - t * 2], look: [0, 42, 0] }),                       // hero: low, looking up
      () => orbit(95, 28, 0.5),                                                       // circling
      () => ({ pos: [12 - t * 3, 50, 38], look: [0, 49, 0], roll: 0.05 }),          // the face, close
      () => ({ pos: [0, 45, 210 - t * 6], look: [0, 40, 0] }),                       // wide: the whole temple
      () => ({ pos: [118, 32, 34 - t * 9], look: [0, 38, 0] }),                       // from the side, tracking
      () => ({ pos: [0, 150 - t * 5, 70], look: [0, 30, 0] }),                        // from above
      () => ({ pos: [-34 + t * 4, 24, 70], look: [0, 40, 0], roll: 0.28 }),          // tilted
      () => ({ pos: [-62, 4, 58], look: [0, 46, 0] }),                                // three-quarter, low
    ];
    switch (sec) {
      case 'intro': {
        const d = 160 - 86 * M.k, h = 46 - 16 * M.k, y = 0.22 * (1 - M.k);
        return { pos: [sin(y) * d, h, cos(y) * d], look: [0, 34 + 6 * (1 - M.k), 0] };
      }
      case 'groove': return [() => ({ pos: [sin(t * 0.1) * 20, 28, 76], look: [0, 34, 0] }), SHOTS[7], SHOTS[4], () => orbit(90, 30, 0.15)][n % 4]();
      case 'build': {
        if (M.silent) return { pos: [0, 49, 30 - t * 4], look: [0, 49, 0] };            // frozen on its face
        const k = M.k, last = M.rem <= 2;
        if (last) return { pos: [0, 46 - t * 2, 46 - t * 6], look: [0, 46, 0] };
        return [SHOTS[3], SHOTS[4], SHOTS[0], () => ({ pos: [0, 30, 80 - 30 * k], look: [0, 40, 0] })][n % 4]();
      }
      case 'drop': {
        if (dropI < 2) {
          // blasted back and spinning, then a fast low orbit
          const d = 48 + 230 * (1 - Math.exp(-t * 2.0)), a = t * 0.9, h = 30 + 24 * sin(t * 0.8);
          return { pos: [sin(a) * d, h, cos(a) * d], look: [0, 38, 0], roll: 0.15 * sin(t * 1.3) };
        }
        return SHOTS[n % SHOTS.length]();
      }
      case 'break': return orbit(88, 32, 0.12);
      default: return orbit(90, 30, 0.1);
    }
  }

  onBar(bar, section) {
    const first = section !== this.section;
    this.bar = bar; this.section = section;
    const cam = document.getElementById('camVideo'), camOn = !!(cam && cam.srcObject);
    const go = () => { this.mode = 'yours'; this.music.variant = 'fight';   // a different, darker track for the fight
      this.message('YOUR TURN', 'Open hands steer · punch at the screen · swing up · both fists at once · chain the hits', 8000); };
    if (first && section === 'break' && !this.yoursShown) {
      this.yoursShown = true;
      if (camOn) go(); else { this.message('YOUR TURN', 'Turn on ✋ Hands (top right) to take control', 7000); this.waitCam = true; }
    } else if (this.waitCam && camOn) { this.waitCam = false; go(); }
  }
}
