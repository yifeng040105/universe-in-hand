// Universe in Hand — ray-marched volumetric nebula inside a unit sphere.
// Emission (glowing gas) adds light; absorption (dark dust) dims what is behind it.
import * as THREE from 'three';
import { rng, gauss, starTint, starMaterial, pointsFrom, glowSprite } from './stars.js?v=26';

const VERT = /* glsl */`
  varying vec3 vPos;
  void main() { vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const FRAG = /* glsl */`
  uniform vec3 uCam;        // camera position in the sphere's local space
  uniform float uTime, uSeed, uDensity, uGlow, uSteps;
  uniform vec3 uColA, uColB, uColC;   // outer gas, inner gas, hot core
  uniform vec3 uStretch;    // squash the cloud into pillars / sheets
  varying vec3 vPos;

  float h(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float n(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(h(i), h(i + vec3(1,0,0)), f.x), mix(h(i + vec3(0,1,0)), h(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(h(i + vec3(0,0,1)), h(i + vec3(1,0,1)), f.x), mix(h(i + vec3(0,1,1)), h(i + vec3(1,1,1)), f.x), f.y), f.z); }
  float fbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * n(p); p = p * 2.03 + 1.7; a *= 0.5; } return s; }

  // gas density, a 0..1 "temperature" (hot core) and a 0..1 hue mix (which gas glows)
  vec3 field(vec3 p) {
    vec3 q = p * uStretch * 2.1 + uSeed;
    vec3 w = vec3(n(q * 0.8 + uTime * 0.02), n(q * 0.8 + 4.3), n(q * 0.8 + 8.9)) - 0.5;
    float f = fbm(q * 1.5 + w * 2.2);
    float r = length(p);
    // ragged outline: noise eats into the edge so the cloud is never a clean ball
    float shell = smoothstep(1.0, 0.3, r + (f - 0.5) * 0.9);
    float d = pow(smoothstep(0.47, 0.82, f), 1.5) * shell;
    float temp = clamp(1.3 - r * 1.9 + (f - 0.5) * 0.8, 0.0, 1.0);
    float hue = smoothstep(-0.12, 0.18, w.y + (0.45 - r) * 0.5);
    return vec3(d, temp, hue);
  }

  void main() {
    vec3 ro = uCam, rd = normalize(vPos - uCam);
    float b = dot(ro, rd), c = dot(ro, ro) - 1.0, hh = b * b - c;
    if (hh < 0.0) discard;
    hh = sqrt(hh);
    float t0 = max(-b - hh, 0.0), t1 = -b + hh;
    if (t1 <= 0.0) discard;
    float dt = (t1 - t0) / uSteps;
    float t = t0 + dt * h(vec3(gl_FragCoord.xy, uTime));   // jitter hides banding
    vec3 col = vec3(0.0);
    float T = 1.0;
    for (int i = 0; i < 64; i++) {
      if (float(i) >= uSteps) break;
      vec3 p = ro + rd * t;
      vec3 f = field(p);
      if (f.x > 0.002) {
        vec3 e = mix(uColA, uColB, f.z);
        e = mix(e, uColC, smoothstep(0.6, 1.0, f.y));
        float a = f.x * uDensity * dt;
        col += T * e * a * uGlow * (0.45 + 0.9 * f.y * f.y);
        T *= exp(-a * 2.2);
        if (T < 0.03) break;
      }
      t += dt;
    }
    gl_FragColor = vec4(col, 1.0 - T);   // premultiplied: emission + dust
  }`;

/** o: { seed, radius, colA, colB, colC, density, glow, stretch:[x,y,z], stars } */
export function makeNebula(o) {
  const group = new THREE.Group();
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uCam: { value: new THREE.Vector3() }, uTime: { value: 0 }, uSeed: { value: o.seed * 1.37 },
      uDensity: { value: o.density ?? 5 }, uGlow: { value: o.glow ?? 0.4 }, uSteps: { value: 48 },
      uColA: { value: new THREE.Color(...o.colA) }, uColB: { value: new THREE.Color(...o.colB) },
      uColC: { value: new THREE.Color(...o.colC) }, uStretch: { value: new THREE.Vector3(...(o.stretch || [1, 1, 1])) },
    },
    vertexShader: VERT, fragmentShader: FRAG,
    side: THREE.BackSide, transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  const vol = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), mat);
  vol.scale.setScalar(o.radius);
  vol.renderOrder = 4;
  const tmp = new THREE.Vector3();
  vol.onBeforeRender = (_r, _s, cam) => { mat.uniforms.uCam.value.copy(vol.worldToLocal(tmp.copy(cam.position))); };
  group.add(vol);

  // young hot stars being born inside the cloud
  const r = rng(o.seed + 99), n = o.stars ?? 900, R = o.radius;
  const A = { pos: new Float32Array(n * 3), col: new Float32Array(n * 3), size: new Float32Array(n) };
  for (let i = 0; i < n; i++) {
    const rad = R * 0.55 * Math.pow(r(), 1.6);
    let x = gauss(r), y = gauss(r), z = gauss(r);
    const l = Math.hypot(x, y, z) || 1, b = Math.pow(r(), 8), tc = starTint(r, 0.35);
    A.pos.set([x / l * rad, y / l * rad, z / l * rad], i * 3);
    const k = 0.22 + 1.3 * b;
    A.col.set([tc[0] * k, tc[1] * k, tc[2] * k], i * 3);
    A.size[i] = R * (0.006 + 0.03 * b);
  }
  const sm = starMaterial();
  const pts = pointsFrom(A, sm);
  pts.renderOrder = 5;
  group.add(pts);
  if (n) group.add(glowSprite(o.colC, R * 0.35, 0.18));
  group.userData.materials = [sm];
  group.userData.volume = mat;
  group.userData.spin = o.spin ?? 0.004;
  return group;
}
