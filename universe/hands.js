// Universe in Hand — hand control (MediaPipe Hand Landmarker, up to two hands).
//   one hand pinched (thumb + index):
//     drag                         → LOOK: turn the view, like dragging the sky (release, move back, pinch again)
//     push toward / pull from camera → FLY: forward / backward toward where the cursor points
//     (one mode at a time, switching by itself when the other movement clearly takes over)
//   both hands pinched              → BOOST: fly fast toward the point between them; hold longer = faster
//   point at a world for 1 s        → travel there
//   point at any button for 1 s     → press it (Enter world, Back to universe)
//   inside a world: thumb + index + middle pinched on a button for 3 s → press it (Clear, Leave world)
// Inside a world (api.inHarp()) the hands are handed to the harp instead of flying.
import { HandLandmarker, FilesetResolver } from 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
import { iso, shape, pinchGap, triGap, TRI_ON, TRI_OFF } from './pose.js?v=26';

const PINCH_ON = 0.3, PINCH_OFF = 0.48;   // thumb–index gap / palm length (hysteresis)
const DWELL_MS = 1000;                    // point at a world or a button this long to travel / press it
const HARP_PRESS_MS = 3000;               // inside a world, a three-finger pinch must rest on a button this long
const PRESS_GRACE_MS = 600;               // a press keeps counting through drop-outs shorter than this
// telling real hands from look-alikes (a face is sometimes taken for a hand)
// Two hands wanted: strict (a face must not pass as the second hand). One hand wanted: lenient, because MediaPipe
// then keeps only its best candidate anyway, and a hand in front of a dark background scores low but is real.
const STRICT = { minHandDetectionConfidence: 0.7, minHandPresenceConfidence: 0.7, minTrackingConfidence: 0.6, minScore: 0.75 };
const LENIENT = { minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5, minScore: 0.5 };
const MIN_PALM = 0.035;                   // drop "hands" whose palm is implausibly small in the image
const MATCH_DIST = 0.2;                   // a detection continues the nearest known hand within this distance
const LOOK_GAIN = 0.6;                    // screen px of hand movement → look input
const PUSH_DEAD = 0.07, PUSH_GAIN = 24;   // one-hand push: hand-size change (log) below the dead zone is ignored
const INTENT_PUSH = 0.1;                  // LOOK → FLY: hand moved this much closer/further than a moment ago
const INTENT_PX = 40;                     // FLY → LOOK: back near the start depth and moved this far sideways
const BOOST_MIN = 6, BOOST_MAX = 16, BOOST_RAMP_MS = 1500;   // two-hand boost thrust per camera frame
const SMOOTH = 0.3;                       // cursor smoothing (0 = frozen, 1 = raw)
const LOST_MS = 250;                      // keep a hand through short tracking drop-outs
const CONN = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];

/** api: { look(dx,dy), zoom(amount, {x,y} aim point, boost), setPointer({x,y}|null), hovered(), current(), visit(world),
 *         inHarp(), harpHands([{side, lm:[{x,y}×21] screen px}], now) } */
export function initHands(api) {
  const btn = document.getElementById('handsBtn');
  const video = document.getElementById('camVideo');
  const sk = document.getElementById('camSkel'), skx = sk.getContext('2d');
  const hud = document.getElementById('hud'), hx = hud.getContext('2d');
  const tip = document.getElementById('handTip');
  let landmarker = null, running = false, lastVT = -1, numHands = 2, nextId = 1;
  const track = {};     // per hand (by handedness): { cur, pose, delta, size, size0, ref, start, intent, spd, push, seen }
  let dwell = null;     // { world, since } while pointing at a world
  let boostSince = 0;   // when both hands started pinching (0 = no boost)
  let press = null;     // { el, since } while pointing at a button

  function size() {
    const d = devicePixelRatio;
    hud.width = innerWidth * d; hud.height = innerHeight * d;
    hx.setTransform(d, 0, 0, d, 0, 0);
  }
  addEventListener('resize', size);
  size();

  btn.onclick = async () => {
    if (running) return stop();
    btn.disabled = true;
    btn.textContent = 'Starting…';
    try {
      if (!landmarker) {
        const fs = await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm');
        landmarker = await HandLandmarker.createFromOptions(fs, {
          baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task', delegate: 'GPU' },
          runningMode: 'VIDEO', numHands: 2,
          minHandDetectionConfidence: STRICT.minHandDetectionConfidence, minHandPresenceConfidence: STRICT.minHandPresenceConfidence,
          minTrackingConfidence: STRICT.minTrackingConfidence,
        });
      }
      video.srcObject = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 } });
      await video.play();
      running = true;
      document.body.classList.add('hands-on');
      btn.textContent = '✋ Hands on';
      tip.textContent = 'Pinch + drag to look · Pinch and push toward the camera to fly, pull back to reverse · Pinch both hands to boost · Point at a world for 1 s to travel';
      requestAnimationFrame(loop);
    } catch (e) {
      btn.textContent = '✋ Hands';
      tip.textContent = 'Camera unavailable: ' + (e.message || e);
      document.body.classList.add('hands-tip');
    }
    btn.disabled = false;
  };

  // no mouse needed: if this page was already allowed to use the camera, start hand control right away
  navigator.permissions?.query({ name: 'camera' }).then((r) => { if (r.state === 'granted' && !running) btn.click(); }).catch(() => {});

  function stop() {
    running = false;
    video.srcObject && video.srcObject.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
    document.body.classList.remove('hands-on');
    btn.textContent = '✋ Hands';
    hx.clearRect(0, 0, innerWidth, innerHeight);
    for (const k in track) delete track[k];
    dwell = null; boostSince = 0;
    api.setPointer(null);
  }

  // the visible, enabled [data-dwell] button nearest to p, counting a generous margin around each one
  const PRESS_PAD = 40;
  function buttonNear(p) {
    let best = null, bd = Infinity;
    for (const el of document.querySelectorAll('[data-dwell]')) {
      if (el.disabled || el.offsetParent === null) continue;
      const cs = getComputedStyle(el);
      if (cs.pointerEvents === 'none' || cs.visibility === 'hidden') continue;   // its panel is hidden
      const r = el.getBoundingClientRect();
      const dx = Math.max(r.left - p.x, 0, p.x - r.right), dy = Math.max(r.top - p.y, 0, p.y - r.bottom);
      const d = Math.hypot(dx, dy);
      if (d <= PRESS_PAD && d < bd) { bd = d; best = el; }
    }
    return best;
  }

  // camera image → screen point (mirrored; the central 80 % of the camera covers the whole screen)
  // camera image → screen point (mirrored). By default the central 80 % of the camera covers the screen; a game can ask
  // for another area (e.g. a higher one, so the hand never has to drop out of view to reach the bottom of the screen)
  const DEFAULT_AREA = { x0: 0.1, x1: 0.9, y0: 0.1, y1: 0.9 };
  const toScreen = (p) => {
    const A = (api.camArea && api.camArea()) || DEFAULT_AREA;
    return { x: ((1 - p.x) - A.x0) / (A.x1 - A.x0) * innerWidth, y: (p.y - A.y0) / (A.y1 - A.y0) * innerHeight };
  };

  const aspect = () => (video.videoWidth / video.videoHeight) || 16 / 9;
  // 'pinch' | 'point' | 'open' | 'fist' | 'other' — 3D, so a sideways hand reads correctly
  function classify(h, was) {
    const L = iso(h, aspect());
    if (api.inHarp()) {                         // three-finger pinch only matters inside a world (button press)
      const g3 = triGap(L);
      if (was === 'tri' ? g3 < TRI_OFF : g3 < TRI_ON) return 'tri';
    }
    const gap = pinchGap(L);
    if (was === 'pinch' ? gap < PINCH_OFF : gap < PINCH_ON) return 'pinch';
    return shape(L);
  }

  // one pinching hand: decide between LOOK (drag) and FLY (push/pull), switching when the other movement takes over
  function updateIntent(t) {
    t.spd = (t.spd || 0) * 0.8 + Math.hypot(t.delta.x, t.delta.y) * 0.2;   // sideways speed, px per frame
    if (t.intent === 'drag') {
      // a slowly trailing depth reference; a clear push or pull away from it (while not sweeping sideways,
      // which also changes the apparent hand size) switches to FLY
      t.ref += (t.size - t.ref) * 0.03;
      // a slow, steady push also counts: depth changed a lot since the hand last swept sideways
      if (Math.hypot(t.cur.x - t.start.x, t.cur.y - t.start.y) > 60) { t.start = { ...t.cur }; t.size0 = t.size; }
      const slow = Math.abs(Math.log(t.size / t.size0)) > 0.15;
      if ((Math.abs(Math.log(t.size / t.ref)) > INTENT_PUSH && t.spd < 6) || slow) {
        if (slow) t.ref = t.size0;
        t.intent = 'push'; t.size0 = t.ref; t.start = { ...t.cur };
      }
    } else {
      // back near the starting depth and moving sideways switches back to LOOK
      const moved = Math.hypot(t.cur.x - t.start.x, t.cur.y - t.start.y), z = Math.abs(Math.log(t.size / t.size0));
      if (z < PUSH_DEAD && moved > INTENT_PX) { t.intent = 'drag'; t.ref = t.size; }
      if (z >= PUSH_DEAD) t.start = { ...t.cur };
    }
    t.push = t.intent === 'push' ? Math.log(t.size / t.size0) : 0;
  }

  function loop(now) {
    if (!running) return;
    requestAnimationFrame(loop);
    if (video.currentTime === lastVT) { draw(now); return; }
    lastVT = video.currentTime;
    // how many hands this moment needs (a one-hand game only looks for one: fewer chances to mistake a face)
    const want = (api.maxHands && api.maxHands()) || 2;
    const mode = want === 1 ? LENIENT : STRICT;
    if (want !== numHands) {
      numHands = want;
      landmarker.setOptions({ numHands: want, minHandDetectionConfidence: mode.minHandDetectionConfidence,
        minHandPresenceConfidence: mode.minHandPresenceConfidence, minTrackingConfidence: mode.minTrackingConfidence });
    }
    const res = landmarker.detectForVideo(video, now);
    // keep only confident, plausible hands
    const hands = (res.landmarks || []).filter((h, i) => (res.handedness?.[i]?.[0]?.score ?? 1) >= mode.minScore
      && Math.hypot(h[0].x - h[9].x, h[0].y - h[9].y) >= MIN_PALM);
    // each detection continues the nearest known hand (by wrist position), so a stray detection can never take over
    // the state of a real hand the way matching by its left/right label could
    const used = new Set(), slots = [];
    hands.forEach((h) => {
      let slot = null, bd = MATCH_DIST;
      for (const [k, t] of Object.entries(track)) {
        if (used.has(k) || !t.w || now - t.seen > LOST_MS) continue;
        const d = Math.hypot(t.w.x - h[0].x, t.w.y - h[0].y);
        if (d < bd) { bd = d; slot = k; }
      }
      if (!slot) slot = 'hand' + (nextId++);
      used.add(slot);
      slots.push(slot);
      const t = track[slot] || (track[slot] = { pose: null });
      t.w = { x: h[0].x, y: h[0].y };
      const pose = classify(h, t.pose);
      // cursor: the pinch point while pinching (three fingers: their centre), the index fingertip otherwise
      const raw = pose === 'pinch' ? toScreen({ x: (h[4].x + h[8].x) / 2, y: (h[4].y + h[8].y) / 2 })
        : pose === 'tri' ? toScreen({ x: (h[4].x + h[8].x + h[12].x) / 3, y: (h[4].y + h[8].y + h[12].y) / 3 }) : toScreen(h[8]);
      if (!t.cur || now - t.seen > LOST_MS) t.cur = { ...raw };
      const prev = { ...t.cur };
      t.cur.x += (raw.x - t.cur.x) * SMOOTH;
      t.cur.y += (raw.y - t.cur.y) * SMOOTH;
      // hand size in the image = closeness to the camera (aspect-corrected palm length), smoothed
      const sz = Math.hypot((h[0].x - h[9].x) * (video.videoWidth / video.videoHeight || 1.78), h[0].y - h[9].y);
      t.size = t.size ? t.size + (sz - t.size) * 0.3 : sz;
      if (pose === 'pinch' && t.pose !== 'pinch') {   // a new pinch starts in LOOK mode
        t.size0 = t.size; t.ref = t.size; t.start = { ...t.cur }; t.intent = 'drag'; t.spd = 0;
      }
      t.delta = pose === 'pinch' && t.pose === 'pinch' ? { x: t.cur.x - prev.x, y: t.cur.y - prev.y } : { x: 0, y: 0 };
      if (pose === 'pinch') updateIntent(t); else t.push = 0;
      t.pose = pose; t.seen = now;
    });
    for (const k in track) if (now - track[k].seen > LOST_MS) delete track[k];
    if (api.inHarp()) api.harpHands(hands.map((h, i) => ({ side: slots[i], lm: h.map(toScreen), iso: iso(h, aspect()) })), now);
    act(now);
    drawInset(hands);
    draw(now);
  }

  function act(now) {
    const hs = Object.values(track).filter((t) => now - t.seen < 80);
    const pinching = hs.filter((t) => t.pose === 'pinch');

    // a fingertip resting on (or near) a button presses it after 1 s — pointing or an open hand, not a pinch;
    // works in the universe and inside a world
    // inside a world only a three-finger pinch presses, and slowly (open hands play strings there)
    const harpMode = api.inHarp(), need = harpMode ? HARP_PRESS_MS : DWELL_MS;
    const finger = harpMode ? hs.find((t) => t.pose === 'tri')
      : hs.find((t) => t.pose === 'point') || hs.find((t) => t.pose === 'open' || t.pose === 'other');
    const el = finger ? buttonNear(finger.cur) : null;
    const unmark = (b) => { b.classList.remove('dwelling'); b.style.removeProperty('--p'); };
    // a press survives short tracking drop-outs (the gesture flickering for a frame must not restart the count)
    if (!el && press && now - press.seen > PRESS_GRACE_MS) { unmark(press.el); press = null; }
    if (el) {
      if (press && press.el !== el) { unmark(press.el); press = null; }
      if (!press) press = { el, since: now };
      press.seen = now;
      const ms = harpMode && el.dataset.pressMs ? +el.dataset.pressMs : need;   // a button may set its own time
      const k = press.since === Infinity ? 1 : Math.min(1, (now - press.since) / ms);
      el.classList.add('dwelling');
      el.style.setProperty('--p', k.toFixed(3));
      if (k >= 1 && press.since !== Infinity) { el.click(); press.since = Infinity; }
    }
    if (api.inHarp()) { boostSince = 0; dwell = null; api.setPointer(null); return; }   // the harp handles the rest

    if (pinching.length === 2) {
      // BOOST: both hands pinched fly fast toward the point between them, faster the longer they hold
      if (!boostSince) boostSince = now;
      const k = Math.min(1, (now - boostSince) / BOOST_RAMP_MS);
      const aim = { x: (pinching[0].cur.x + pinching[1].cur.x) / 2, y: (pinching[0].cur.y + pinching[1].cur.y) / 2 };
      api.zoom(BOOST_MIN + (BOOST_MAX - BOOST_MIN) * k, aim, true);
    } else {
      boostSince = 0;
      const t = pinching[0];
      if (t && t.intent === 'drag') api.look(t.delta.x * LOOK_GAIN, t.delta.y * LOOK_GAIN);
      if (t && t.intent === 'push') {
        // joystick: the further past the dead zone, the faster; hold still to keep moving
        const z = Math.abs(t.push) > PUSH_DEAD ? t.push - Math.sign(t.push) * PUSH_DEAD : 0;
        if (z) api.zoom(z * PUSH_GAIN, t.cur);
      }
    }

    // pointing: the fingertip is the mouse; holding it on a world travels there
    const pointer = hs.find((t) => t.pose === 'point') || (pinching.length ? null : hs[0]);
    api.setPointer(pointer ? pointer.cur : null);
    const target = pointer && pointer.pose === 'point' && !press ? api.hovered() : null;
    if (target && target !== api.current()) {
      if (!dwell || dwell.world !== target) dwell = { world: target, since: now };
      if (now - dwell.since > DWELL_MS) { api.visit(target); dwell = null; }
    } else dwell = null;
  }

  /* ---------- drawing ---------- */
  function drawInset(hands) {
    const w = sk.width = sk.clientWidth * devicePixelRatio, h = sk.height = sk.clientHeight * devicePixelRatio;
    skx.clearRect(0, 0, w, h);
    skx.lineWidth = 1.5 * devicePixelRatio;
    for (const lm of hands) {
      const P = lm.map((p) => ({ x: (1 - p.x) * w, y: p.y * h }));
      skx.strokeStyle = 'rgba(140, 230, 255, .8)';
      skx.beginPath();
      for (const [a, b] of CONN) { skx.moveTo(P[a].x, P[a].y); skx.lineTo(P[b].x, P[b].y); }
      skx.stroke();
      skx.fillStyle = '#fff';
      for (const p of P) { skx.beginPath(); skx.arc(p.x, p.y, 1.6 * devicePixelRatio, 0, 7); skx.fill(); }
    }
  }

  const CYAN = '140, 230, 255', GOLD = '255, 217, 160';
  function reticle(x, y, r, c, spin) {
    hx.strokeStyle = `rgba(${c}, .9)`;
    hx.lineWidth = 1.4;
    for (let k = 0; k < 4; k++) {
      const a0 = spin + k * Math.PI / 2;
      hx.beginPath(); hx.arc(x, y, r, a0 + 0.25, a0 + Math.PI / 2 - 0.25); hx.stroke();
      hx.beginPath();
      hx.moveTo(x + Math.cos(a0) * (r + 4), y + Math.sin(a0) * (r + 4));
      hx.lineTo(x + Math.cos(a0) * (r + 9), y + Math.sin(a0) * (r + 9));
      hx.stroke();
    }
    hx.fillStyle = `rgba(${c}, .9)`;
    hx.beginPath(); hx.arc(x, y, 2.2, 0, 7); hx.fill();
  }

  function drawPress(now) {
    if (!press || press.since === Infinity) return;
    const all = Object.values(track), harpMode = api.inHarp();
    const t = harpMode ? all.find((h) => h.pose === 'tri')
      : all.find((h) => h.pose === 'point') || all.find((h) => h.pose === 'open' || h.pose === 'other');
    if (!t) return;
    const ms = harpMode ? (+press.el.dataset.pressMs || HARP_PRESS_MS) : DWELL_MS;
    const k = Math.min(1, (now - press.since) / ms);
    hx.save();
    hx.strokeStyle = `rgba(${GOLD}, .95)`;
    hx.lineWidth = 2.5;
    hx.beginPath(); hx.arc(t.cur.x, t.cur.y, 22, -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2); hx.stroke();
    hx.restore();
  }

  function draw(now) {
    hx.clearRect(0, 0, innerWidth, innerHeight);
    drawPress(now);
    if (api.inHarp()) return;                          // inside a world the harp draws the hands
    const hs = Object.values(track).filter((t) => now - t.seen < LOST_MS);
    if (!hs.length) return;
    const pinching = hs.filter((t) => t.pose === 'pinch');
    const boost = pinching.length === 2;
    hx.save();
    hx.lineCap = 'round';
    hx.font = '10px Inter, system-ui';
    hx.textAlign = 'center';

    if (boost) {
      // boost: a line between both hands, the aim point in the middle, a speed arc that fills as it ramps up
      const [a, b] = pinching, mx = (a.cur.x + b.cur.x) / 2, my = (a.cur.y + b.cur.y) / 2;
      const k = boostSince ? Math.min(1, (now - boostSince) / BOOST_RAMP_MS) : 0;
      hx.strokeStyle = `rgba(${GOLD}, .4)`;
      hx.lineWidth = 1.2;
      hx.setLineDash([3, 7]);
      hx.beginPath(); hx.moveTo(a.cur.x, a.cur.y); hx.lineTo(b.cur.x, b.cur.y); hx.stroke();
      hx.setLineDash([]);
      reticle(mx, my, 14, GOLD, now * 0.004);
      hx.strokeStyle = `rgba(${GOLD}, .95)`;
      hx.lineWidth = 2.5;
      hx.beginPath(); hx.arc(mx, my, 26, -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2); hx.stroke();
      hx.fillStyle = `rgba(${GOLD}, .9)`;
      hx.fillText('BOOST', mx, my + 44);
    }
    for (const t of hs) {
      const pinch = t.pose === 'pinch', r = pinch ? 10 : 18, { x, y } = t.cur;
      reticle(x, y, r, pinch ? GOLD : CYAN, now * 0.0012);
      if (!pinch || boost) continue;
      hx.fillStyle = `rgba(${GOLD}, .9)`;
      hx.fillText(t.intent === 'push' ? 'FLY' : 'LOOK', x, y + r + 20);
      if (t.intent === 'push') {                        // push / pull gauge beside the cursor
        const z = Math.max(-0.4, Math.min(0.4, t.push || 0)), active = Math.abs(z) > PUSH_DEAD;
        hx.strokeStyle = `rgba(${GOLD}, .3)`;
        hx.lineWidth = 2;
        hx.beginPath(); hx.moveTo(x + 24, y - 20); hx.lineTo(x + 24, y + 20); hx.stroke();
        hx.strokeStyle = `rgba(${GOLD}, ${active ? 0.95 : 0.45})`;
        hx.lineWidth = 3;
        hx.beginPath(); hx.moveTo(x + 24, y); hx.lineTo(x + 24, y - z * 50); hx.stroke();
        if (active) { hx.textAlign = 'left'; hx.fillText(z > 0 ? 'FORWARD' : 'BACK', x + 32, y + 4); hx.textAlign = 'center'; }
      }
    }
    if (dwell) {                                       // travel countdown around the pointing finger
      const t = hs.find((h) => h.pose === 'point');
      if (t) {
        const k = Math.min(1, (now - dwell.since) / DWELL_MS);
        hx.strokeStyle = `rgba(${GOLD}, .95)`;
        hx.lineWidth = 2.5;
        hx.beginPath(); hx.arc(t.cur.x, t.cur.y, 28, -Math.PI / 2, -Math.PI / 2 + k * Math.PI * 2); hx.stroke();
        hx.font = '11px Inter, system-ui'; hx.fillStyle = `rgba(${GOLD}, .9)`;
        hx.fillText(dwell.world.name.toUpperCase(), t.cur.x, t.cur.y + 48);
      }
    }
    hx.restore();
  }
}
