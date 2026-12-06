// Universe in Hand — procedural galaxies made of point stars.
// Types: 'spiral' (grand design), 'barred', 'flocculent' (many loose arms), 'elliptical'.
import * as THREE from 'three';
import { rng, gauss, starTint, starMaterial, pointsFrom, glowSprite } from './stars.js?v=26';

function buffers(n) {
  return { pos: new Float32Array(n * 3), col: new Float32Array(n * 3), size: new Float32Array(n), n: 0 };
}
function push(B, x, y, z, c, k, s) {
  const i = B.n++;
  B.pos[i * 3] = x; B.pos[i * 3 + 1] = y; B.pos[i * 3 + 2] = z;
  B.col[i * 3] = c[0] * k; B.col[i * 3 + 1] = c[1] * k; B.col[i * 3 + 2] = c[2] * k;
  B.size[i] = s;
}
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

const CORE = [1.0, 0.74, 0.45];     // old, warm stars
const ARM = [0.48, 0.64, 1.0];      // young, hot stars
const HII = [1.0, 0.36, 0.55];      // glowing hydrogen clouds
const DUST = [0.035, 0.022, 0.016];

/**
 * o: { type, seed, radius, count, arms, pitch (rad), bar (fraction of radius), coreColor, armColor, hiiColor }
 * Returns a THREE.Group, with userData.spin (rad/s) and userData.materials (for uScale updates).
 */
export function makeGalaxy(o) {
  const r = rng(o.seed);
  const R = o.radius, N = o.count;
  const core = o.coreColor || CORE, armC = o.armColor || ARM, hiiC = o.hiiColor || HII;
  const G = o.gain ?? (o.type === 'elliptical' ? 0.03 : 0.2);   // keeps dense cores from burning out
  const S = buffers(Math.floor(N * 1.25) + 4000);   // stars, unresolved haze, HII clumps
  const haze = (x, y, z, c, k, s) => { if (S.n < S.size.length - 4000) push(S, x, y, z, c, k, s); };
  const D = buffers(Math.floor(N * 0.22));   // dust
  const group = new THREE.Group();

  if (o.type === 'elliptical') {
    for (let i = 0; i < N; i++) {
      // de Vaucouleurs-like: dense centre, long faint envelope
      const rad = R * Math.min(1.25, 0.012 + 0.09 * Math.pow(-Math.log(1 - r() * 0.999), 1.7));
      let x = gauss(r), y = gauss(r), z = gauss(r);
      const l = Math.hypot(x, y, z) || 1;
      x = x / l * rad; y = y / l * rad * 0.62; z = z / l * rad * 0.82;
      const t = rad / R, c = mix3([1.0, 0.86, 0.66], [1.0, 0.7, 0.48], r() * 0.6);
      const b = Math.pow(r(), 6);
      push(S, x, y, z, c, G * (1.5 - 1.1 * Math.min(1, t)) * (0.55 + 1.6 * b), (0.35 + 1.1 * b) * R * 0.012);
      if (r() < 0.05) haze(x, y, z, c, G * 0.25, R * 0.07);
    }
    group.add(glowSprite([1.0, 0.8, 0.6], R * 0.9, 0.12));
    group.add(glowSprite([1.0, 0.7, 0.5], R * 2.6, 0.03, [[0, 1], [0.3, 0.35], [1, 0]]));
  } else {
    const arms = o.arms || 2, pitch = o.pitch || 0.32, bar = o.type === 'barred' ? (o.bar || 0.28) : 0;
    const r0 = bar ? R * bar : R * 0.06;
    const flocc = o.type === 'flocculent';
    const armAngle = (rad, k) => k * (2 * Math.PI / arms) + Math.log(Math.max(rad, r0) / r0) / Math.tan(pitch);

    for (let i = 0; i < N; i++) {
      const u = r();
      if (u < 0.16) {                                  // bulge
        const rad = Math.abs(gauss(r)) * R * 0.11;
        let x = gauss(r), y = gauss(r), z = gauss(r);
        const l = Math.hypot(x, y, z) || 1;
        const c = mix3(core, [1, 0.93, 0.8], r() * 0.5), b = Math.pow(r(), 5);
        push(S, x / l * rad, y / l * rad * 0.8, z / l * rad, c, G * (0.9 + 2 * b), (0.4 + 1.2 * b) * R * 0.012);
        if (r() < 0.06) haze(x / l * rad, y / l * rad * 0.8, z / l * rad, c, G * 0.25, R * 0.06);
      } else if (bar && u < 0.26) {                    // bar
        const x = (r() * 2 - 1) * r0, z = gauss(r) * r0 * 0.13, y = gauss(r) * R * 0.012;
        push(S, x, y, z, mix3(core, [1, 0.9, 0.75], r()), G * 1.3, R * 0.009);
        if (r() < 0.08) haze(x, y, z, core, G * 0.22, R * 0.05);
      } else if (u < (flocc ? 0.66 : 0.8)) {           // arms
        const k = Math.floor(r() * arms);
        const rad = Math.min(R * 1.05, r0 + R * 0.30 * -Math.log(1 - r() * 0.985));
        const t = rad / R;
        const th = armAngle(rad, k) + gauss(r) * (flocc ? 0.35 : 0.12);
        const w = R * (0.018 + 0.05 * t) * (flocc ? 1.6 : 1);
        const x = Math.cos(th) * rad + gauss(r) * w, z = Math.sin(th) * rad + gauss(r) * w;
        const y = gauss(r) * R * 0.03 * (1.3 - 0.7 * t);   // a real disc thickness, not a sheet
        const young = Math.exp(-((gauss(r) * 0.6) ** 2));
        const c = mix3(mix3(core, armC, Math.min(1, t * 2.2)), [0.92, 0.95, 1], r() * 0.12);
        const b = Math.pow(r(), 7);
        push(S, x, y, z, c, G * (0.75 + 2.2 * b) * (1.15 - 0.55 * t) * (0.7 + 0.5 * young), (0.35 + 1.4 * b) * R * 0.011);
        if (r() < 0.08) haze(x, y, z, c, G * 0.12, R * (0.045 + 0.03 * r()));
        // dust lane on the inner (trailing) edge of the arm
        if (D.n < D.size.length && r() < 0.22 && rad > r0 * 1.2 && rad < R * 0.8) {
          const dth = armAngle(rad, k) - 0.16 + gauss(r) * 0.05, dw = R * 0.02;
          push(D, Math.cos(dth) * rad + gauss(r) * dw, gauss(r) * R * 0.012, Math.sin(dth) * rad + gauss(r) * dw,
            DUST, 1, R * (0.018 + 0.016 * r()));
        }
      } else {                                         // smooth disc between the arms
        const rad = R * 0.32 * -Math.log(1 - r() * 0.97), th = r() * Math.PI * 2;
        const t = rad / R, c = mix3(core, [0.95, 0.92, 0.9], Math.min(1, t * 1.5)), b = Math.pow(r(), 6);
        push(S, Math.cos(th) * rad, gauss(r) * R * 0.035, Math.sin(th) * rad, c, G * (0.45 + 1.4 * b) * (1.1 - 0.6 * t), (0.3 + 1.0 * b) * R * 0.011);
        if (r() < 0.07) haze(Math.cos(th) * rad, gauss(r) * R * 0.018, Math.sin(th) * rad, c, G * 0.15, R * 0.06);
      }
    }
    // pink star-forming clumps strung along the arms
    const clumps = Math.floor(R * (flocc ? 0.9 : 0.6));
    for (let j = 0; j < clumps && S.n < S.size.length - 80; j++) {
      const k = Math.floor(r() * arms), rad = r0 + (R - r0) * (0.2 + 0.75 * r());
      const th = armAngle(rad, k) + gauss(r) * 0.06;
      const cx = Math.cos(th) * rad, cz = Math.sin(th) * rad, cs = R * (0.008 + 0.012 * r());
      const n = 20 + Math.floor(r() * 50);
      for (let q = 0; q < n; q++) {
        const c = r() < 0.75 ? hiiC : [0.75, 0.85, 1.0];
        push(S, cx + gauss(r) * cs, gauss(r) * cs * 0.4, cz + gauss(r) * cs, c, G * (1.4 + r() * 1.8), R * (0.012 + 0.02 * r()));
      }
    }
    group.add(glowSprite(core, R * 0.55, 0.2));
    group.add(glowSprite([1, 0.85, 0.7], R * 0.16, 0.6));
    group.add(glowSprite(mix3(core, armC, 0.5), R * 2.4, 0.04, [[0, 1], [0.3, 0.3], [1, 0]]));
  }

  // a faint spherical halo of old stars and a few dense globular clusters around the disc
  const haloN = Math.floor(N * (o.type === 'elliptical' ? 0.01 : 0.02));
  const H = buffers(haloN + 14 * 260);
  for (let i = 0; i < haloN; i++) {
    const rad = R * (0.2 + 1.3 * Math.pow(r(), 0.7));
    let x = gauss(r), y = gauss(r), z = gauss(r);
    const l = Math.hypot(x, y, z) || 1, b = Math.pow(r(), 10);
    push(H, x / l * rad, y / l * rad * 0.85, z / l * rad, starTint(r, -0.2), 0.03 + 0.6 * b, R * (0.005 + 0.01 * b));
  }
  for (let k = 0; k < 14; k++) {
    let x = gauss(r), y = gauss(r), z = gauss(r);
    const l = Math.hypot(x, y, z) || 1, rad = R * (0.35 + 0.9 * r()), cs = R * (0.008 + 0.01 * r());
    const cx = x / l * rad, cy = y / l * rad * 0.8, cz = z / l * rad;
    for (let q = 0; q < 260; q++) {
      const g = Math.pow(r(), 2.5);
      push(H, cx + gauss(r) * cs * (0.3 + g * 2), cy + gauss(r) * cs * (0.3 + g * 2), cz + gauss(r) * cs * (0.3 + g * 2),
        [1, 0.88, 0.7], 0.18 + 0.35 * r(), R * 0.004);
    }
  }

  const trim = (B) => ({ pos: B.pos.subarray(0, B.n * 3), col: B.col.subarray(0, B.n * 3), size: B.size.subarray(0, B.n) });
  const starMat = starMaterial();
  const stars = pointsFrom(trim(S), starMat);
  stars.renderOrder = 2;
  group.add(stars);
  const mats = [starMat];
  if (D.n) {
    const dustMat = starMaterial({ opacity: 0.32, dark: true });
    const dust = pointsFrom(trim(D), dustMat);
    dust.renderOrder = 3;
    group.add(dust);
    mats.push(dustMat);
  }
  const haloMat = starMaterial();
  const halo = pointsFrom(trim(H), haloMat);
  halo.renderOrder = 1;
  group.add(halo);
  mats.push(haloMat);
  group.userData.materials = mats;
  group.userData.spin = o.spin ?? 0.012;
  return group;
}
