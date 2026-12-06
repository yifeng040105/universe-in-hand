// Universe in Hand — hand pose from MediaPipe landmarks, using 3D distances so a hand turned
// sideways reads the same as one facing the camera.
// Landmarks must be in one consistent unit on all axes (see iso() below).

// [knuckle, middle joint (PIP), tip] for index, middle, ring and little finger
const FINGERS = [[5, 6, 8], [9, 10, 12], [13, 14, 16], [17, 18, 20]];
const EXT = 1.15;     // tip much further from the wrist than the middle joint → finger straight
const CURL = 1.0;     // tip closer to the wrist than the middle joint → finger curled in

const d3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

// MediaPipe gives x as a fraction of the image width, y of the height, z on roughly the x scale
export function iso(lm, aspect) { return lm.map((p) => ({ x: p.x * aspect, y: p.y, z: p.z * aspect })); }

// per finger: tip-to-wrist / middle-joint-to-wrist
export function fingerRatios(L) {
  return FINGERS.map(([, p, t]) => d3(L[t], L[0]) / Math.max(1e-6, d3(L[p], L[0])));
}

// three-finger pinch thresholds (thumb tip to both index and middle tips / palm length), shared by all games:
// loose enough that a middle finger which almost touches still counts
export const TRI_ON = 0.5, TRI_OFF = 0.65;

// thumb–index gap relative to palm length (wrist → middle knuckle)
export function pinchGap(L) { return d3(L[4], L[8]) / Math.max(1e-6, d3(L[0], L[9])); }
// three-finger pinch: the larger of the thumb–index and thumb–middle gaps, relative to palm length
export function triGap(L) { return Math.max(d3(L[4], L[8]), d3(L[4], L[12])) / Math.max(1e-6, d3(L[0], L[9])); }

// 'fist' | 'point' | 'open' | 'other'
export function shape(L) {
  const r = fingerRatios(L);
  const ext = r.map((v) => v > EXT), curl = r.map((v) => v < CURL);
  if (curl[0] && curl[1] && (curl[2] || curl[3])) return 'fist';
  if (ext[0] && ext[1] && ext[2] && ext[3]) return 'open';
  if (ext[0] && curl[1] && curl[2]) return 'point';
  return 'other';
}
