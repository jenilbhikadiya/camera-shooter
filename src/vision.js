// Finds people in the camera feed with MediaPipe's pose model and works out,
// for each one, an on-screen body box, a head box and the colour of their top.
// Loaded only when laser tag starts, so solo mode stays light.

const MP_VERSION = '1.3.0';
const WASM = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`;
const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';

let landmarker = null;
let loading = null;

export function loadVision(onProgress) {
  if (landmarker) return Promise.resolve(landmarker);
  if (loading) return loading;
  loading = (async () => {
    onProgress?.('Loading body tracking…');
    const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision');
    const fileset = await FilesetResolver.forVisionTasks(WASM);
    const make = (delegate) => PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL, delegate },
      runningMode: 'VIDEO',
      numPoses: 4,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    try { landmarker = await make('GPU'); } catch { landmarker = await make('CPU'); }
    return landmarker;
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

// Small canvas to read the colour of each person's top.
const sampler = document.createElement('canvas');
const sctx = sampler.getContext('2d', { willReadFrequently: true });

let lastTs = -1;
/**
 * Runs the model on the current video frame and maps results to screen pixels
 * (the video is shown with object-fit: cover, so it is scaled and cropped).
 * Returns [{ box, head, rgb }] with boxes as {x0,y0,x1,y1} in CSS pixels.
 */
export function detectPeople(video, now) {
  if (!landmarker || video.readyState < 2 || !video.videoWidth) return null;
  const ts = Math.max(now, lastTs + 1);
  lastTs = ts;
  const res = landmarker.detectForVideo(video, ts);
  const vw = video.videoWidth, vh = video.videoHeight;
  const W = innerWidth, H = innerHeight;
  const s = Math.max(W / vw, H / vh);
  const ox = (W - vw * s) / 2, oy = (H - vh * s) / 2;
  const toX = (nx) => ox + nx * vw * s;
  const toY = (ny) => oy + ny * vh * s;

  const people = [];
  const poses = res?.landmarks || [];
  if (poses.length) {
    sampler.width = 96;
    sampler.height = Math.round(96 * vh / vw);
    sctx.drawImage(video, 0, 0, sampler.width, sampler.height);
  }
  for (const lm of poses) {
    const seen = lm.filter((p) => (p.visibility ?? 1) > 0.4);
    if (seen.length < 6) continue;
    let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
    for (const p of seen) {
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
      y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
    }
    // Head: landmarks 0–10 (nose, eyes, ears, mouth).
    let hx0 = 1, hy0 = 1, hx1 = 0, hy1 = 0;
    for (let i = 0; i <= 10; i++) {
      const p = lm[i];
      hx0 = Math.min(hx0, p.x); hx1 = Math.max(hx1, p.x);
      hy0 = Math.min(hy0, p.y); hy1 = Math.max(hy1, p.y);
    }
    const hw = (hx1 - hx0), hh = (hy1 - hy0);
    const headPad = Math.max(hw, hh) * 0.45;
    const head = {
      x0: toX(hx0 - headPad), x1: toX(hx1 + headPad),
      y0: toY(hy0 - headPad * 1.8), y1: toY(hy1 + headPad * 0.8),
    };
    const padX = (x1 - x0) * 0.12, padY = (y1 - y0) * 0.06;
    const box = {
      x0: toX(x0 - padX), x1: toX(x1 + padX),
      y0: Math.min(toY(y0 - padY), head.y0), y1: toY(y1 + padY),
    };
    people.push({ box, head, rgb: torsoColour(lm) });
  }
  return people;
}

// Average colour inside the shoulders–hips quad (the top someone is wearing).
function torsoColour(lm) {
  const ls = lm[11], rs = lm[12], lh = lm[23], rh = lm[24];
  const pts = [ls, rs, lh, rh];
  const cx = (ls.x + rs.x + lh.x + rh.x) / 4;
  const cy = (ls.y + rs.y + lh.y + rh.y) / 4;
  let r = 0, g = 0, b = 0, n = 0;
  const w = sampler.width, h = sampler.height;
  // Sample a grid shrunk toward the centre so arms and background stay out.
  for (let i = 0; i < 5; i++) {
    for (let j = 0; j < 5; j++) {
      const u = 0.25 + i * 0.125, v = 0.2 + j * 0.15;
      const topX = ls.x + (rs.x - ls.x) * u, topY = ls.y + (rs.y - ls.y) * u;
      const botX = lh.x + (rh.x - lh.x) * u, botY = lh.y + (rh.y - lh.y) * u;
      let x = topX + (botX - topX) * v, y = topY + (botY - topY) * v;
      x = cx + (x - cx) * 0.8; y = cy + (y - cy) * 0.8;
      const px = Math.round(x * w), py = Math.round(y * h);
      if (px < 0 || py < 0 || px >= w || py >= h) continue;
      const d = sctx.getImageData(px, py, 1, 1).data;
      r += d[0]; g += d[1]; b += d[2]; n++;
    }
  }
  if (!n || pts.some((p) => (p.visibility ?? 1) < 0.3)) return null;
  return [r / n, g / n, b / n];
}

// Shirt colours players pick from. Matching is done in a rough perceptual space.
export const COLOURS = [
  { id: 'red', label: 'Red', rgb: [200, 40, 45] },
  { id: 'orange', label: 'Orange', rgb: [235, 120, 40] },
  { id: 'yellow', label: 'Yellow', rgb: [230, 205, 60] },
  { id: 'green', label: 'Green', rgb: [55, 150, 75] },
  { id: 'blue', label: 'Blue', rgb: [45, 85, 190] },
  { id: 'purple', label: 'Purple', rgb: [120, 60, 160] },
  { id: 'pink', label: 'Pink', rgb: [230, 120, 170] },
  { id: 'black', label: 'Black', rgb: [30, 30, 34] },
  { id: 'grey', label: 'Grey', rgb: [125, 125, 128] },
  { id: 'white', label: 'White', rgb: [230, 230, 228] },
];
export const colourById = (id) => COLOURS.find((c) => c.id === id) || COLOURS[0];

function toLab([r, g, b]) {
  const f = (c) => { c /= 255; return c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92; };
  const R = f(r), G = f(g), B = f(b);
  let x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  let y = (R * 0.2126 + G * 0.7152 + B * 0.0722);
  let z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const g3 = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  x = g3(x); y = g3(y); z = g3(z);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
/** Distance between a seen colour and a palette colour (lightness counts less: rooms vary). */
export function colourDistance(rgb, paletteId) {
  const a = toLab(rgb), b = toLab(colourById(paletteId).rgb);
  return Math.hypot((a[0] - b[0]) * 0.6, a[1] - b[1], a[2] - b[2]);
}
