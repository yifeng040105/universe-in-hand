// Universe in Hand — first-person navigation.
// Modes:
//   free   — drag to look around, wheel / W S to fly, A D strafe, Q E down/up, Shift = faster
//   orbit  — slowly circling a world after arriving: drag to orbit, wheel to zoom, W A S D to break away
//   travel — scripted curved flight to a world (or home), turning toward it on the way
import * as THREE from 'three';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const STEER = 0.85;                       // max turn rate from the hand stick (rad/s)
const FLY_KEYS = ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown'];

export class Navigator {
  constructor(camera, dom) {
    this.cam = camera;
    this.mode = 'free';
    this.locked = false;                     // true inside a world: the harp owns the camera
    this.vel = new THREE.Vector3();          // free-flight velocity (units/s)
    this.velocity = new THREE.Vector3();     // measured camera velocity, for warp effects
    this.last = camera.position.clone();
    this.keys = {};
    this.nearest = () => 500;                // set by main.js: distance to the nearest world surface
    this.onLeave = null;                     // called when the user breaks out of an orbit
    const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
    this.yaw = this.tyaw = e.y;
    this.pitch = this.tpitch = e.x;

    dom.addEventListener('pointerdown', (ev) => { this.drag = { x: ev.clientX, y: ev.clientY }; });
    addEventListener('pointermove', (ev) => {
      if (!this.drag) return;
      this.look(ev.clientX - this.drag.x, ev.clientY - this.drag.y);
      this.drag = { x: ev.clientX, y: ev.clientY };
    });
    addEventListener('pointerup', () => { this.drag = null; });
    dom.addEventListener('wheel', (ev) => { ev.preventDefault(); this.push(-ev.deltaY); }, { passive: false });
    addEventListener('keydown', (ev) => { this.keys[ev.code] = true; if (FLY_KEYS.includes(ev.code)) this.toFree(); });
    addEventListener('keyup', (ev) => { this.keys[ev.code] = false; });
    addEventListener('blur', () => { this.keys = {}; });
  }

  /* ---- input (also used by hand gestures later) ---- */
  look(dx, dy) {
    if (this.travel || this.locked) return;
    if (this.mode === 'orbit') {
      this.orbit.tth -= dx * 0.004;
      this.orbit.tph = clamp(this.orbit.tph + dy * 0.004, -1.25, 1.35);
      this.orbit.idle = 0;
      return;
    }
    this.tyaw -= dx * 0.0022;
    this.tpitch = clamp(this.tpitch - dy * 0.0022, -1.5, 1.5);
  }
  push(amount) {
    if (this.travel || this.locked) return;
    if (this.mode === 'orbit') {
      const o = this.orbit;
      o.tdist = clamp(o.tdist * Math.exp(-amount * 0.0012), o.min, o.max);
      o.idle = 0;
      return;
    }
    this.vel.addScaledVector(this.forward(), amount * this.cruise() * 0.006);
  }
  // Hand flight stick, sent every camera frame (ignored once stale):
  //   sx, sy  -1..1 turn rate (hand offset from the screen centre, dead zone already removed)
  //   drive   0..1 fly forward     brake  true = stop
  setStick(sx, sy, drive, brake) { this.stick = { sx, sy, drive, brake, t: performance.now() }; }
  // push along a given world direction (hand: fly toward the cursor); in an orbit it zooms instead
  pushToward(amount, dir) {
    if (this.travel || this.locked) return;
    if (this.mode === 'orbit') return this.push(amount);
    this.vel.addScaledVector(dir, amount * this.cruise() * 0.006);
  }
  liveStick() { return this.stick && performance.now() - this.stick.t < 200 ? this.stick : null; }
  forward() { return new THREE.Vector3(0, 0, -1).applyQuaternion(this.cam.quaternion); }
  // flying speed scales with free space: slow near worlds, fast in the void
  cruise() { return clamp(this.nearest(this.cam.position) * 0.55, 12, 1400); }

  toFree() {
    if (this.mode !== 'orbit' || this.locked) return;
    this.mode = 'free';
    const e = new THREE.Euler().setFromQuaternion(this.cam.quaternion, 'YXZ');
    this.yaw = this.tyaw = e.y;
    this.pitch = this.tpitch = e.x;
    this.vel.set(0, 0, 0);
    this.onLeave && this.onLeave();
  }

  /* ---- scripted flights ---- */
  // fly to a world and start orbiting it. up = the world's spin axis.
  visit(center, radius, up, onArrive) {
    const U = up.clone().normalize();
    const X = new THREE.Vector3(1, 0, 0).projectOnPlane(U);
    if (X.lengthSq() < 1e-4) X.set(0, 0, 1).projectOnPlane(U);
    X.normalize();
    const Z = new THREE.Vector3().crossVectors(U, X);
    const d = this.cam.position.clone().sub(center).projectOnPlane(U);
    const th = d.lengthSq() > 1e-6 ? Math.atan2(d.dot(Z), d.dot(X)) : 0;
    const orbit = { center: center.clone(), U, X, Z, th, tth: th, ph: 0.5, tph: 0.5,
      dist: radius * 2.3, tdist: radius * 2.3, min: radius * 0.35, max: radius * 7, idle: 0 };
    const to = this.orbitPos(orbit);
    this.fly(to, center, () => { this.mode = 'orbit'; this.orbit = orbit; onArrive && onArrive(); });
  }
  // fly to a point and look at target, then free flight
  goto(pos, target, onArrive) {
    this.fly(pos.clone(), target.clone(), () => {
      this.mode = 'free';
      const e = new THREE.Euler().setFromQuaternion(this.cam.quaternion, 'YXZ');
      this.yaw = this.tyaw = e.y;
      this.pitch = this.tpitch = e.x;
      onArrive && onArrive();
    });
  }
  fly(to, lookAt, done) {
    const from = this.cam.position.clone(), L = from.distanceTo(to);
    const fwd = this.forward();
    // a curved path: leave along the current heading, arrive along the approach direction
    const c1 = from.clone().addScaledVector(fwd, L * 0.35);
    const c2 = to.clone().addScaledVector(to.clone().sub(lookAt).normalize(), L * 0.35);
    this.travel = { from, c1, c2, to, lookAt, q0: this.cam.quaternion.clone(), t0: performance.now(),
      ms: clamp(1800 + L * 1.4, 2400, 7500), done };
    this.mode = 'travel';
    this.vel.set(0, 0, 0);
  }
  orbitPos(o) {
    const c = Math.cos(o.ph);
    return o.center.clone()
      .addScaledVector(o.X, Math.cos(o.th) * c * o.dist)
      .addScaledVector(o.Z, Math.sin(o.th) * c * o.dist)
      .addScaledVector(o.U, Math.sin(o.ph) * o.dist);
  }

  update(dt) {
    const cam = this.cam;
    if (this.travel) {
      const t = this.travel, k = Math.min(1, (performance.now() - t.t0) / t.ms), e = ease(k), u = 1 - e;
      cam.position.set(0, 0, 0)
        .addScaledVector(t.from, u * u * u).addScaledVector(t.c1, 3 * u * u * e)
        .addScaledVector(t.c2, 3 * u * e * e).addScaledVector(t.to, e * e * e);
      const m = new THREE.Matrix4().lookAt(cam.position, t.lookAt, cam.up);
      const q = new THREE.Quaternion().setFromRotationMatrix(m);
      cam.quaternion.copy(t.q0).slerp(q, ease(Math.min(1, k * 2.2)));
      if (k >= 1) { this.travel = null; t.done && t.done(); }
    } else if (this.locked) {
      this.vel.set(0, 0, 0);                 // parked inside a world (the harp drifts the camera itself)
    } else if (this.mode === 'orbit') {
      const o = this.orbit, S = this.liveStick();
      if (S && S.drive > 0) { this.toFree(); return this.update(dt); }   // driving forward leaves the orbit
      if (S) { o.tth -= S.sx * 1.1 * dt; o.tph = clamp(o.tph + S.sy * 0.8 * dt, -1.25, 1.35); if (S.sx || S.sy) o.idle = 0; }
      o.idle += dt;
      if (o.idle > 2.5) o.tth += dt * 0.035;            // drift slowly when left alone
      const s = 1 - Math.exp(-dt * 4);
      o.th += (o.tth - o.th) * s; o.ph += (o.tph - o.ph) * s; o.dist += (o.tdist - o.dist) * s;
      cam.position.copy(this.orbitPos(o));
      cam.lookAt(o.center);
    } else {
      const S = this.liveStick();
      if (S) {
        this.tyaw -= S.sx * STEER * dt;
        this.tpitch = clamp(this.tpitch - S.sy * STEER * 0.75 * dt, -1.5, 1.5);
      }
      const s = 1 - Math.exp(-dt * 9);
      this.yaw += (this.tyaw - this.yaw) * s;
      this.pitch += (this.tpitch - this.pitch) * s;
      cam.quaternion.setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ'));
      const K = this.keys, acc = this.cruise() * (K.ShiftLeft || K.ShiftRight ? 5 : 1.6);
      const f = this.forward(), r = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);
      if (K.KeyW || K.ArrowUp) this.vel.addScaledVector(f, acc * dt * 2);
      if (K.KeyS || K.ArrowDown) this.vel.addScaledVector(f, -acc * dt * 2);
      if (K.KeyD) this.vel.addScaledVector(r, acc * dt * 2);
      if (K.KeyA) this.vel.addScaledVector(r, -acc * dt * 2);
      if (K.KeyE) this.vel.addScaledVector(up, acc * dt * 2);
      if (K.KeyQ) this.vel.addScaledVector(up, -acc * dt * 2);
      if (S && S.drive > 0) {
        // ease toward cruising speed along the view direction (so steering also steers the flight)
        const want = f.clone().multiplyScalar(this.cruise() * 0.9 * S.drive);
        this.vel.lerp(want, 1 - Math.exp(-dt * 1.4));
      } else {
        this.vel.multiplyScalar(Math.exp(-dt * (S && S.brake ? 7 : 1.6)));
      }
      cam.position.addScaledVector(this.vel, dt);
    }
    if (dt > 0) this.velocity.copy(cam.position).sub(this.last).divideScalar(dt);
    this.last.copy(cam.position);
  }
}
