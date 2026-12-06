// Universe in Hand — shared helpers, point-star material, background sky.
import * as THREE from 'three';

// deterministic random numbers, so the universe is the same on every load
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function gauss(r) {
  let u = 0;
  while (!u) u = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}

// star colours by temperature (cool red → hot blue), weighted toward sun-like stars
const STAR_TINTS = [
  [1.0, 0.62, 0.42], [1.0, 0.76, 0.55], [1.0, 0.87, 0.72], [1.0, 0.95, 0.88],
  [0.96, 0.97, 1.0], [0.82, 0.88, 1.0], [0.68, 0.78, 1.0],
];
export function starTint(r, bias = 0) {
  const k = Math.min(STAR_TINTS.length - 1, Math.max(0, Math.floor((r() * 0.85 + bias) * STAR_TINTS.length)));
  return STAR_TINTS[k];
}

// Soft round stars drawn as points. uScale converts world size → pixels (set on resize).
// attenuate=false keeps a fixed pixel size (for the far star sphere).
export function starMaterial({ attenuate = true, blending = THREE.AdditiveBlending, opacity = 1, dark = false } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 1 }, uPR: { value: 1 }, uOpacity: { value: opacity }, uTime: { value: 0 } },
    vertexShader: /* glsl */`
      attribute float size;
      attribute vec3 color;
      uniform float uScale, uPR, uTime;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float s = ${attenuate ? 'size * uScale / max(-mv.z, 0.001)' : 'size * uPR'};
        // tiny stars fade out instead of flickering at sub-pixel size
        vAlpha = clamp(s / 1.6, 0.0, 1.0);
        ${attenuate ? '' : 'vAlpha *= 0.85 + 0.15 * sin(uTime * 1.3 + position.x * 0.37 + position.y * 0.11);'}
        gl_PointSize = clamp(s, 1.6, 42.0);   // cap: huge overlapping points are what slows integrated GPUs
        vColor = color;
      }`,
    fragmentShader: /* glsl */`
      uniform float uOpacity;
      varying vec3 vColor;
      varying float vAlpha;
      void main() {
        vec2 d = gl_PointCoord - 0.5;
        float r2 = dot(d, d) * 4.0;
        if (r2 > 1.0) discard;
        float a = exp(-r2 * 4.5) + 0.12 * exp(-r2 * 1.2);
        ${dark
          ? 'gl_FragColor = vec4(vColor, a * vAlpha * uOpacity);'
          : 'gl_FragColor = vec4(vColor * a * vAlpha * uOpacity, 1.0);'}
      }`,
    blending, transparent: true, depthWrite: false,
    // dark dust only absorbs light: result = background * (1 - alpha); it never paints grey on black
    ...(dark ? { blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.OneMinusSrcAlphaFactor } : {}),
  });
}

export function pointsFrom(arrays, material) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(arrays.pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(arrays.col, 3));
  g.setAttribute('size', new THREE.BufferAttribute(arrays.size, 1));
  const p = new THREE.Points(g, material);
  p.frustumCulled = false;
  return p;
}

// a radial-gradient sprite texture (used for galaxy cores and halos)
const glowCache = {};
export function glowTexture(stops = [[0, 1], [0.2, 0.45], [0.5, 0.1], [1, 0]]) {
  const key = JSON.stringify(stops);
  if (glowCache[key]) return glowCache[key];
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(128, 128, 0, 128, 128, 128);
  for (const [o, a] of stops) gr.addColorStop(o, `rgba(255,255,255,${a})`);
  g.fillStyle = gr;
  g.fillRect(0, 0, 256, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return (glowCache[key] = t);
}
export function glowSprite(color, scale, intensity = 1, stops) {
  const m = new THREE.SpriteMaterial({
    map: glowTexture(stops), color: new THREE.Color(...color).multiplyScalar(intensity),
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
  });
  const s = new THREE.Sprite(m);
  s.scale.setScalar(scale);
  return s;
}

// far star sphere (fixed pixel size) + near field stars (parallax when flying)
export function makeStarfield() {
  const group = new THREE.Group();
  const r = rng(7);
  const far = 36000;
  const A = { pos: new Float32Array(far * 3), col: new Float32Array(far * 3), size: new Float32Array(far) };
  for (let i = 0; i < far; i++) {
    // concentrate some stars toward a faint galactic band
    let x = gauss(r), y = gauss(r), z = gauss(r);
    if (r() < 0.45) y *= 0.18;
    const l = Math.hypot(x, y, z) || 1, R = 9000;
    A.pos.set([x / l * R, y / l * R, z / l * R], i * 3);
    const b = Math.pow(r(), 14);                      // most stars faint, a few bright
    const t = starTint(r);
    const k = 0.05 + 0.06 * r() + 1.6 * b;
    A.col.set([t[0] * k, t[1] * k, t[2] * k], i * 3);
    A.size[i] = 0.8 + 2.6 * b;
  }
  const farMat = starMaterial({ attenuate: false });
  group.add(pointsFrom(A, farMat));

  group.userData.materials = [farMat];
  return group;
}

// very faint dusty sky behind everything (keeps space from looking flat black)
export function makeSky() {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      varying vec3 vDir;
      float h(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float n(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(h(i), h(i + vec3(1,0,0)), f.x), mix(h(i + vec3(0,1,0)), h(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(h(i + vec3(0,0,1)), h(i + vec3(1,0,1)), f.x), mix(h(i + vec3(0,1,1)), h(i + vec3(1,1,1)), f.x), f.y), f.z); }
      float fbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 6; i++) { s += a * n(p); p = p * 2.02 + 3.1; a *= 0.5; } return s; }
      void main() {
        vec3 d = normalize(vDir);
        float band = exp(-d.y * d.y * 9.0);
        float f = fbm(d * 3.0 + vec3(0.0, 0.0, 2.0));
        float dust = smoothstep(0.45, 0.75, fbm(d * 7.0 + 11.0));
        vec3 col = vec3(0.0015, 0.002, 0.005);
        col += band * (vec3(0.013, 0.011, 0.018) * f + vec3(0.008, 0.005, 0.004) * f * f) * (1.0 - 0.75 * dust);
        col += vec3(0.005, 0.003, 0.009) * smoothstep(0.55, 0.9, fbm(d * 2.0 + 5.0));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const s = new THREE.Mesh(new THREE.SphereGeometry(12000, 48, 32), m);
  s.renderOrder = -10;
  return s;
}

// Particles that fill the space around the camera and wrap around it, so there is always
// something drifting past (depth and speed cues). With streaks=true it also draws warp lines
// that stretch with the camera velocity.
export function makeDust({ count = 24000, size = 1400, seed = 5, tint = [0.75, 0.82, 1.0], bright = 0.35, dot = 2.2, streaks = 0 } = {}) {
  const r = rng(seed);
  const group = new THREE.Group();
  const uniforms = { uCam: { value: new THREE.Vector3() }, uVel: { value: new THREE.Vector3() }, uSize: { value: size },
    uScale: { value: 1 }, uPR: { value: 1 }, uOpacity: { value: 1 }, uTime: { value: 0 } };
  const WRAP = /* glsl */`
    uniform vec3 uCam, uVel; uniform float uSize;
    vec3 wrapPos(vec3 p) { return uCam + mod(p - uCam + 0.5 * uSize, uSize) - 0.5 * uSize; }
    float edgeFade(vec3 w) { return 1.0 - smoothstep(0.3 * uSize, 0.5 * uSize, length(w - uCam)); }`;

  const pos = new Float32Array(count * 3), col = new Float32Array(count * 3), siz = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos.set([r() * size, r() * size, r() * size], i * 3);
    const b = Math.pow(r(), 6), t = r() < 0.7 ? tint : starTint(r), k = bright * (0.3 + 1.7 * b);
    col.set([t[0] * k, t[1] * k, t[2] * k], i * 3);
    siz[i] = dot * (0.5 + 1.5 * b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('size', new THREE.BufferAttribute(siz, 1));
  const pm = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: WRAP + /* glsl */`
      attribute float size; attribute vec3 color; uniform float uScale;
      varying vec3 vColor; varying float vAlpha;
      void main() {
        vec3 w = wrapPos(position);
        vec4 mv = viewMatrix * vec4(w, 1.0);
        gl_Position = projectionMatrix * mv;
        float s = size * uScale / max(-mv.z, 0.001);
        vAlpha = edgeFade(w) * clamp(s / 1.6, 0.0, 1.0) * smoothstep(0.0, 0.06 * uSize, -mv.z);
        gl_PointSize = clamp(s, 1.4, 24.0);
        vColor = color;
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vColor; varying float vAlpha;
      void main() { vec2 d = gl_PointCoord - 0.5; float r2 = dot(d, d) * 4.0; if (r2 > 1.0) discard;
        gl_FragColor = vec4(vColor * exp(-r2 * 4.0) * vAlpha, 1.0); }`,
    blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
  });
  const pts = new THREE.Points(g, pm);
  pts.frustumCulled = false;
  group.add(pts);
  const mats = [pm];

  if (streaks) {
    // two vertices per streak: the head at the particle, the tail pulled back along the velocity
    const n = streaks, sp = new Float32Array(n * 6), tail = new Float32Array(n * 2), sc = new Float32Array(n * 6);
    for (let i = 0; i < n; i++) {
      const p = [r() * size, r() * size, r() * size], t = r() < 0.6 ? tint : starTint(r), k = 0.5 + r();
      sp.set(p, i * 6); sp.set(p, i * 6 + 3);
      tail[i * 2] = 0; tail[i * 2 + 1] = 1;
      sc.set([t[0] * k, t[1] * k, t[2] * k, t[0] * k, t[1] * k, t[2] * k], i * 6);
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    lg.setAttribute('tail', new THREE.BufferAttribute(tail, 1));
    lg.setAttribute('color', new THREE.BufferAttribute(sc, 3));
    const lm = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: WRAP + /* glsl */`
        attribute float tail; attribute vec3 color;
        varying vec3 vColor; varying float vAlpha;
        void main() {
          vec3 w = wrapPos(position);
          float speed = length(uVel);
          w -= uVel * tail * 0.07;
          gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
          vAlpha = edgeFade(w) * smoothstep(250.0, 2200.0, speed) * (1.0 - 0.85 * tail);
          vColor = color;
        }`,
      fragmentShader: /* glsl */`
        varying vec3 vColor; varying float vAlpha;
        void main() { gl_FragColor = vec4(vColor * vAlpha, 1.0); }`,
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
    });
    const lines = new THREE.LineSegments(lg, lm);
    lines.frustumCulled = false;
    group.add(lines);
    mats.push(lm);
  }
  group.userData.materials = mats;
  group.userData.uniforms = uniforms;
  return group;
}
