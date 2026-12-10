// Her face, on this device only, in a worker: MediaPipe Face Landmarker (the GPU when it can, the CPU otherwise).
// Small camera frames come in as ImageBitmaps; out go a handful of numbers: where her eyes are in the frame, how far
// apart (for distance), which way her head is turned, and how much she smiles, closes her eyes or opens her mouth.
// No picture and no landmark ever leaves this worker.
//
// in:  { type: 'init' }            -> { type: 'ready', delegate, ms } | { type: 'error', message }
//      { type: 'frame', bitmap, t } -> { type: 'face', t, ms, face: {...} | null }
import { FilesetResolver, FaceLandmarker } from '/vendor/mediapipe/vision_bundle.mjs';

const BASE = '/vendor/mediapipe/';
let lm = null;
let lastT = 0;

async function create(delegate) {
  const files = await FilesetResolver.forVisionTasks(`${BASE}wasm`, true);
  return FaceLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: `${BASE}face_landmarker.task`, delegate },
    ...(delegate === 'GPU' ? { canvas: new OffscreenCanvas(1, 1) } : {}),
    runningMode: 'VIDEO',
    numFaces: 1,
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: true,
    minFaceDetectionConfidence: 0.5,
    minFacePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
}

const r3 = (v) => Math.round(v * 1000) / 1000;
const deg = (r) => Math.round((r * 180) / Math.PI);

// The few numbers the app needs, from one detection.
function summarize(res, w, h) {
  const pts = res.faceLandmarks?.[0];
  if (!pts?.length) return null;
  const P = (i) => pts[i] || pts[0];
  // pupils if the model gave irises (478 points), outer eye corners otherwise
  const [a, b] = pts.length >= 478 ? [P(468), P(473)] : [P(33), P(263)];
  const ar = h / w;
  const iod = Math.hypot(a.x - b.x, (a.y - b.y) * ar);
  const bs = {};
  for (const c of res.faceBlendshapes?.[0]?.categories || []) bs[c.categoryName] = c.score;
  // head rotation from the face's transformation matrix (column-major 4x4)
  let yaw = 0;
  let pitch = 0;
  let roll = 0;
  const m = res.facialTransformationMatrixes?.[0]?.data;
  if (m?.length === 16) {
    // rows of the rotation part
    const r00 = m[0], r10 = m[1], r20 = m[2], r21 = m[6], r22 = m[10];
    yaw = deg(Math.asin(Math.max(-1, Math.min(1, -r20))));
    pitch = deg(Math.atan2(r21, r22));
    roll = deg(Math.atan2(r10, r00));
  }
  // lip gap against the eye distance: wide open (a yawn) is well above talking
  const gap = Math.hypot(P(13).x - P(14).x, (P(13).y - P(14).y) * ar) / Math.max(1e-3, iod);
  return {
    x: r3((a.x + b.x) / 2),
    y: r3((a.y + b.y) / 2),
    iod: r3(iod),
    yaw,
    pitch,
    roll,
    smile: r3(((bs.mouthSmileLeft || 0) + (bs.mouthSmileRight || 0)) / 2),
    blink: r3(((bs.eyeBlinkLeft || 0) + (bs.eyeBlinkRight || 0)) / 2),
    jaw: r3(bs.jawOpen || 0),
    gap: r3(gap),
  };
}

self.onmessage = async (ev) => {
  const m = ev.data;
  if (m.type === 'init') {
    const t0 = performance.now();
    for (const delegate of ['GPU', 'CPU']) {
      try {
        lm = await create(delegate);
        postMessage({ type: 'ready', delegate, ms: Math.round(performance.now() - t0) });
        return;
      } catch (e) {
        if (delegate === 'CPU') postMessage({ type: 'error', message: String(e?.message || e) });
      }
    }
  } else if (m.type === 'frame') {
    const { bitmap } = m;
    if (!lm) return bitmap?.close?.();
    const t0 = performance.now();
    let face = null;
    try {
      // timestamps must keep increasing for the tracker
      const t = Math.max(lastT + 1, Math.round(m.t));
      lastT = t;
      face = summarize(lm.detectForVideo(bitmap, t), bitmap.width, bitmap.height);
    } catch (e) {
      postMessage({ type: 'error', message: String(e?.message || e) });
    } finally {
      bitmap.close();
    }
    postMessage({ type: 'face', t: m.t, ms: performance.now() - t0, face });
  } else if (m.type === 'close') {
    try {
      lm?.close();
    } catch {}
    lm = null;
    self.close();
  }
};
