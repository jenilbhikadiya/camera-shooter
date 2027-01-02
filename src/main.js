import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { initTag } from './tag.js';
import { WEAPONS, weaponById } from './weapons.js';
import { career, ACHIEVEMENTS, addAndCheck } from './career.js';
import { CHOICES, getOrientation, setOrientation, isNative } from './orientation.js';
import { settings, CROSS_COLOURS, PERF, perf, DIFFS, diff } from './settings.js';
import { progress, FINISHES } from './progress.js';
import { daily, REWARD } from './daily.js';

// ---------------------------------------------------------------------------
// Camera shooter: an AR arcade shooter.
// The phone camera feed is the background, a transparent three.js layer draws
// blocky drones in the room around you, and the phone's motion sensors turn
// the 3D camera so moving the phone aims. Without a camera (desktop, or a
// sandboxed page) a 3D practice room is drawn instead; without sensors you
// drag (or move the mouse) to aim.
// ---------------------------------------------------------------------------

const $ = (id) => document.getElementById(id);
const D2R = Math.PI / 180;

// ---------- renderer & scenes ----------
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, perf().ratio));
renderer.autoClear = false;
renderer.setClearColor(0x000000, 0);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(65, 1, 0.05, 200);
camera.rotation.order = 'YXZ';
scene.add(camera);
scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x3a2f28, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 1.8);
sun.position.set(4, 10, 3);
scene.add(sun);

// The gun lives in its own scene so it never clips into the world.
const gunScene = new THREE.Scene();
const gunCam = new THREE.PerspectiveCamera(50, 1, 0.01, 10);
gunScene.add(new THREE.HemisphereLight(0xffffff, 0x404050, 1.8));
const gunSun = new THREE.DirectionalLight(0xffffff, 1.6);
gunSun.position.set(-1, 2, 1.5);
gunScene.add(gunSun);

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = gunCam.aspect = w / h;
  // Keep the gun at a sensible size in portrait and landscape.
  camera.fov = w < h ? 72 : 60;
  camera.updateProjectionMatrix();
  gunCam.updateProjectionMatrix();
  placeGun();
}
addEventListener('resize', resize);
settings.onChange((k) => {
  if (k !== 'perf') return;
  renderer.setPixelRatio(Math.min(devicePixelRatio, perf().ratio));
  resize();
});

// ---------- helpers for blocky models ----------
const boxGeo = new THREE.BoxGeometry(1, 1, 1);
const matCache = new Map();
function mat(color, emissive = 0) {
  const key = color + ':' + emissive;
  if (!matCache.has(key)) {
    matCache.set(key, new THREE.MeshLambertMaterial({ color, emissive, flatShading: true }));
  }
  return matCache.get(key);
}
function block(parent, color, sx, sy, sz, x, y, z, emissive) {
  const m = new THREE.Mesh(boxGeo, mat(color, emissive));
  m.scale.set(sx, sy, sz);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

// ---------- the guns ----------
// Realistic CC0 models (assets/guns/CREDITS.md), one per weapon in weapons.js.
// Each is scaled to its real length and wrapped so its barrel points at -Z.
// Until a model has loaded (or if it fails) a simple stand-in is shown.
const gun = new THREE.Group();          // moves with recoil, sway and reload
gunScene.add(gun);
const fallbackGun = new THREE.Group();
{
  const body = 0x23262c, dark = 0x121417;
  block(fallbackGun, body, 0.05, 0.07, 0.36, 0, 0, -0.08);
  block(fallbackGun, dark, 0.025, 0.025, 0.3, 0, 0.02, -0.4);
  block(fallbackGun, body, 0.035, 0.1, 0.05, 0, -0.07, 0.02).rotation.x = 0.3;
  block(fallbackGun, dark, 0.035, 0.11, 0.06, 0, -0.08, -0.12);
  block(fallbackGun, body, 0.045, 0.08, 0.2, 0, -0.01, 0.2);
}
gun.add(fallbackGun);

// Reflections so the metal reads as metal.
{
  const pmrem = new THREE.PMREMGenerator(renderer);
  gunScene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  gunScene.environmentIntensity = 0.6;
}

const gunModels = new Map(); // weapon id -> { root, muzzle: Vector3, magazine?, magRest? }
const gunFailed = new Set(); // weapon ids whose model could not load
const loader = new GLTFLoader();
function loadGun(w) {
  if (gunModels.has(w.id)) return;
  gunModels.set(w.id, null); // loading
  loader.load(new URL(`../assets/guns/${w.file}`, import.meta.url).href, (gltf) => {
    const model = gltf.scene;
    for (const name of w.hide || []) {
      const n = model.getObjectByName(name);
      if (n) n.visible = false;
    }
    model.traverse((o) => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m.map) { // untextured models: give the paint a used, real-metal finish
          const n = (m.name || '').toLowerCase();
          if (n.includes('wood')) { m.roughness = 0.6; m.metalness = 0; }
          else if (n.includes('glass')) { m.roughness = 0.05; m.metalness = 0.2; }
          else if (n.includes('black') || n.includes('polymer')) { m.roughness = 0.62; m.metalness = 0.15; }
          else { m.roughness = 0.38; m.metalness = 0.8; }
        }
      }
    });
    applyFinish(model, progress.finish());
    model.rotation.y = w.rotY;
    const holder = new THREE.Group();
    holder.add(model);
    holder.updateMatrixWorld(true);
    // Measure only what is visible.
    const box = new THREE.Box3();
    model.traverse((o) => {
      if (o.isMesh && isShown(o)) box.expandByObject(o);
    });
    const size = box.getSize(new THREE.Vector3());
    const s = w.length / size.z;
    model.scale.multiplyScalar(s);
    const c = box.getCenter(new THREE.Vector3()).multiplyScalar(s);
    model.position.sub(c); // centre it on the holder
    const muzzle = new THREE.Vector3(0, (box.min.y - box.getCenter(new THREE.Vector3()).y + size.y * w.muzzleY) * s, -size.z * s / 2);
    const magazine = w.magNode ? model.getObjectByName(w.magNode) : null;
    const handle = w.handleNode ? model.getObjectByName(w.handleNode) : null;
    gunModels.set(w.id, {
      root: holder, muzzle,
      magazine, magRest: magazine?.position.clone(),
      handle, handleRest: handle?.position.clone(),
    });
    if (weapon.id === w.id) showGun();
  }, undefined, (e) => { gunFailed.add(w.id); console.warn('Gun model failed to load, using the simple gun:', e); });
}
/** Repaints a gun with a finish from progress.js (all guns share materials with their previews). */
function applyFinish(root, f) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      const n = (m.name || '').toLowerCase();
      if (n.includes('glass') || n.includes('lens')) continue;
      if (!m.userData.orig) m.userData.orig = { color: m.color.clone(), metalness: m.metalness, roughness: m.roughness };
      const o0 = m.userData.orig;
      m.color.copy(o0.color); m.metalness = o0.metalness; m.roughness = o0.roughness;
      if (!f.tint || (n.includes('wood') && !f.gold)) continue;
      const tint = new THREE.Color(f.tint);
      if (m.map) m.color.copy(tint).multiplyScalar(f.gold ? 2.6 : 2.2); // textured: tint the texture
      else m.color.lerp(tint, f.gold ? 0.92 : 0.78);
      if (f.gold) { m.metalness = 1; m.roughness = 0.28; }
      else { m.metalness = Math.min(m.metalness, 0.35); m.roughness = Math.max(m.roughness, 0.55); } // painted, not bare metal
    }
  });
}
function isShown(o) {
  for (let n = o; n; n = n.parent) if (!n.visible) return false;
  return true;
}

// Muzzle flash: a bright starburst sprite plus a quick light on the gun.
const flashTex = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, 'rgba(255,255,230,1)');
  grd.addColorStop(0.25, 'rgba(255,210,90,.95)');
  grd.addColorStop(0.6, 'rgba(255,120,20,.35)');
  grd.addColorStop(1, 'rgba(255,80,0,0)');
  g.fillStyle = grd;
  g.beginPath();
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2, r = i % 2 ? 22 : 64;
    g.lineTo(64 + Math.cos(a) * r, 64 + Math.sin(a) * r);
  }
  g.closePath(); g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();
const flashMesh = new THREE.Sprite(new THREE.SpriteMaterial({
  map: flashTex, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, transparent: true,
}));
flashMesh.renderOrder = 10;
flashMesh.visible = false;
gun.add(flashMesh);
const flashLight = new THREE.PointLight(0xffb347, 0, 1.2, 2);
gun.add(flashLight);

// Spent brass flying out of the ejection port.
const shellGeo = new THREE.CylinderGeometry(0.0045, 0.0045, 0.022, 8).rotateZ(Math.PI / 2);
const shellMat = new THREE.MeshStandardMaterial({ color: 0xc9a24a, metalness: 0.9, roughness: 0.3 });
const shells = [];
function ejectShell() {
  let sh = shells.find((x) => x.t <= 0);
  if (!sh) {
    if (shells.length >= 16) return;
    sh = { m: new THREE.Mesh(shellGeo, shellMat), v: new THREE.Vector3(), t: 0 };
    gunScene.add(sh.m);
    shells.push(sh);
  }
  gun.updateMatrixWorld();
  sh.m.position.set(0.01, 0.03, -0.02).applyMatrix4(gun.matrixWorld);
  sh.v.set(0.9 + Math.random() * 0.5, 0.9 + Math.random() * 0.5, 0.15);
  sh.m.rotation.set(Math.random() * 3, Math.random() * 3, 0);
  sh.m.visible = true;
  sh.t = 0.7;
}
function updateShells(dt) {
  for (const sh of shells) {
    if (sh.t <= 0) continue;
    sh.t -= dt;
    sh.v.y -= 6 * dt;
    sh.m.position.addScaledVector(sh.v, dt);
    sh.m.rotation.x += dt * 20; sh.m.rotation.y += dt * 14;
    if (sh.t <= 0) sh.m.visible = false;
  }
}

// ---------- current weapon ----------
let weapon = WEAPONS[0];
try { weapon = weaponById(localStorage.getItem('camshooter.weapon')); } catch { /* storage blocked */ }
const ammoBy = Object.fromEntries(WEAPONS.map((w) => [w.id, w.mag]));
let switching = 0; // seconds left in the weapon-swap animation
let fireCooldown = 0;
let triggerHeld = false;
WEAPONS.forEach(loadGun);

function showGun() {
  for (const [id, gm] of gunModels) {
    if (!gm) continue;
    if (id === weapon.id) { if (gm.root.parent !== gun) gun.add(gm.root); }
    else if (gm.root.parent) gm.root.parent.remove(gm.root);
  }
  const gm = gunModels.get(weapon.id);
  fallbackGun.visible = !gm;
  const m = gm ? gm.muzzle : new THREE.Vector3(0, 0.02, -0.55);
  flashMesh.position.copy(m).add(new THREE.Vector3(0, 0, -0.05));
  flashLight.position.copy(m);
  placeGun();
}

const gunRest = new THREE.Vector3();
let gunYaw = 0, gunPitch = 0;
const AIM_DIST = 8; // metres: the barrel converges on the crosshair at this range
gun.rotation.order = 'YXZ';
function placeGun() {
  const v = weapon.view[innerWidth < innerHeight ? 'p' : 'l'];
  gunRest.set(settings.get('lefty') ? -v[0] : v[0], v[1], v[2]); // left-handed holds it on the left
  // Point the barrel line (which runs through the muzzle, above the gun's
  // centre) straight at the crosshair, which sits on the camera's centre line.
  const muzzleY = gunModels.get(weapon.id)?.muzzle.y ?? 0.02;
  const dx = -gunRest.x, dy = -(gunRest.y + muzzleY), dz = -AIM_DIST - gunRest.z;
  gunYaw = Math.atan2(-dx, -dz);
  gunPitch = Math.atan2(dy, Math.hypot(dx, dz));
}

function selectWeapon(w) {
  if (w.id === weapon.id && switching <= 0) return;
  ammoBy[weapon.id] = ammo;
  weapon = w;
  ammo = ammoBy[w.id];
  try { localStorage.setItem('camshooter.weapon', w.id); } catch { /* storage blocked */ }
  reloading = 0;
  sfx.stopReload();
  cancelReloadUi();
  $('ammo').parentElement.classList.remove('reload');
  switching = 0.45;
  fireCooldown = 0.45;
  sfx.swap();
  showGun();
  $('weaponBtn').innerHTML = `<b>${w.name}</b><span>${w.kind}</span>`;
  bumpEl($('weaponBtn'));
  updateHud();
  renderLoadout();
}

// ---------- practice room (used when there is no camera feed) ----------
let room = null;
function buildRoom() {
  room = new THREE.Group();
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#e9e4da'; g.fillRect(0, 0, 256, 256);
  g.strokeStyle = '#cfc7b8'; g.lineWidth = 4; g.strokeRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  const walls = new THREE.Mesh(
    new THREE.BoxGeometry(32, 12, 32),
    new THREE.MeshLambertMaterial({ map: tex, side: THREE.BackSide })
  );
  walls.position.y = 4.4;
  room.add(walls);

  const fc = document.createElement('canvas');
  fc.width = fc.height = 128;
  const f = fc.getContext('2d');
  f.fillStyle = '#9b8f80'; f.fillRect(0, 0, 128, 128);
  f.fillStyle = '#8a7f71'; f.fillRect(0, 0, 64, 64); f.fillRect(64, 64, 64, 64);
  const ftex = new THREE.CanvasTexture(fc);
  ftex.wrapS = ftex.wrapT = THREE.RepeatWrapping;
  ftex.repeat.set(16, 16);
  ftex.colorSpace = THREE.SRGBColorSpace;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(31.9, 31.9), new THREE.MeshLambertMaterial({ map: ftex }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -1.55;
  room.add(floor);

  // A few blocky props so turning around feels like being in a room.
  const props = [
    [0x5a4636, 3, 1, 1.4, 6, -1.05, -9],     // desk
    [0x3d6f8e, 1.6, 2.4, 0.2, -6, 0.2, -15.8], // screen on wall
    [0x7b5b3e, 2, 4, 1, -14.4, 0.45, 2],     // shelf
    [0x2f6b4f, 1, 1.2, 1, 9, -0.95, 8],      // plant pot
    [0x6c7b8b, 4, 2.2, 0.15, 15.8, 1.5, -3], // window
    [0x8e3b46, 3.5, 1, 1.6, -5, -1.05, 11],  // sofa
  ];
  for (const [col, sx, sy, sz, x, y, z] of props) block(room, col, sx, sy, sz, x, y, z);
  scene.add(room);
  scene.fog = new THREE.Fog(0xe9e4da, 18, 40);
  renderer.setClearColor(0xe9e4da, 1);
}

// ---------- audio ----------
// Real recordings (CC0, assets/sounds/CREDITS.md) for gunshots and reloads,
// small synthesised blips for the rest. Recordings load on the first tap.
let actx = null;
let noiseBuf = null;
let master = null;
let volumeNode = null;
settings.onChange((k, v) => { if (k === 'volume' && volumeNode) volumeNode.gain.value = v; });
const SAMPLES = ['ak47_shot_1', 'ak47_shot_2', 'pistol_shot_1', 'sniper_shot', 'mag_out', 'mag_in', 'bolt', 'pistol_slide', 'dry_fire', 'hitmarker'];
const buffers = new Map();
function initAudio() {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
    if (!master) {
      // a gentle limiter so rapid fire doesn't clip
      master = actx.createDynamicsCompressor();
      master.threshold.value = -10; master.ratio.value = 8; master.attack.value = 0.002; master.release.value = 0.15;
      volumeNode = actx.createGain();
      volumeNode.gain.value = settings.get('volume');
      master.connect(volumeNode).connect(actx.destination);
    }
    if (!noiseBuf) {
      noiseBuf = actx.createBuffer(1, actx.sampleRate * 0.6, actx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      for (const name of SAMPLES) {
        fetch(new URL(`../assets/sounds/${name}.mp3`, import.meta.url).href)
          .then((r) => r.arrayBuffer())
          .then((ab) => new Promise((ok, bad) => actx.decodeAudioData(ab, ok, bad)))
          .then((buf) => buffers.set(name, buf))
          .catch((e) => console.warn('Sound failed to load:', name, e));
      }
    }
  } catch { actx = null; }
}
const shotVoices = [];
/** Plays a recording; returns the source (or null if not loaded yet). */
function sample(name, { vol = 1, rate = 1, at = 0, shot = false } = {}) {
  const buf = actx && buffers.get(name);
  if (!buf) return null;
  const src = actx.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = rate * (0.97 + Math.random() * 0.06);
  const g = actx.createGain();
  g.gain.value = vol;
  src.connect(g).connect(master);
  src.start(actx.currentTime + at);
  if (shot) { // keep automatic fire from stacking up too many tails
    shotVoices.push({ src, g });
    if (shotVoices.length > 5) {
      const old = shotVoices.shift();
      old.g.gain.setTargetAtTime(0, actx.currentTime, 0.03);
    }
    src.onended = () => { const i = shotVoices.findIndex((v) => v.src === src); if (i >= 0) shotVoices.splice(i, 1); };
  }
  return src;
}
function noise(dur, freq, type, vol) {
  if (!actx) return;
  const t = actx.currentTime;
  const src = actx.createBufferSource();
  src.buffer = noiseBuf;
  const filt = actx.createBiquadFilter();
  filt.type = type; filt.frequency.value = freq;
  const g = actx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(filt).connect(g).connect(master);
  src.start(t); src.stop(t + dur);
}
function tone(f0, f1, dur, type, vol) {
  if (!actx) return;
  const t = actx.currentTime;
  const o = actx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = actx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(master);
  o.start(t); o.stop(t + dur);
}
const STEP_SOUND = { out: ['mag_out', 0.9], in: ['mag_in', 1], bolt: ['bolt', 0.9], slide: ['pistol_slide', 1] };
let reloadVoices = [];
const sfx = {
  shot(w) {
    if (sample(w.shot[0], { rate: w.shot[1], vol: 0.85, shot: true })) return;
    noise(0.13, 1700, 'bandpass', 0.65); tone(380, 80, 0.1, 'square', 0.12); // until recordings load
  },
  hit() { if (!sample('hitmarker', { vol: 0.6 })) tone(900, 1300, 0.06, 'square', 0.08); },
  boom() { noise(0.45, 500, 'lowpass', 0.9); tone(120, 40, 0.35, 'sine', 0.4); },
  hurt() { tone(160, 60, 0.3, 'sawtooth', 0.25); noise(0.2, 300, 'lowpass', 0.5); },
  empty() { if (!sample('dry_fire', { vol: 0.9 })) tone(1400, 1200, 0.03, 'square', 0.06); },
  /** Schedules the gun's reload recordings in step with its animation. */
  reload(w) {
    sfx.stopReload();
    for (const [kind, t] of w.steps) {
      const [name, vol] = STEP_SOUND[kind];
      const v = sample(name, { vol, at: t * w.reload });
      if (v) reloadVoices.push(v);
      else setTimeout(() => tone(700, 900, 0.05, 'square', 0.08), t * w.reload * 1000);
    }
  },
  stopReload() {
    for (const v of reloadVoices) { try { v.stop(); } catch { /* already done */ } }
    reloadVoices = [];
  },
  swap() { sample('bolt', { vol: 0.5, rate: 1.3 }) || tone(500, 700, 0.06, 'square', 0.07); },
  wave() { tone(440, 880, 0.25, 'triangle', 0.15); },
  click() { tone(2200, 1500, 0.03, 'triangle', 0.05); },
};
const buzz = (ms) => { if (!settings.get('vibrate')) return; try { navigator.vibrate?.(ms); } catch { /* not supported */ } };
// A soft tick and tap on every menu button.
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest?.('.panel button, #pauseBtn, #rotate button')) return;
  initAudio(); sfx.click(); buzz(6);
}, true);

// ---------- camera feed ----------
const video = $('cam');
let hasCamera = false;
async function startCamera() {
  const live = video.srcObject?.getVideoTracks?.().some((t) => t.readyState === 'live');
  if (live) { video.play().catch(() => {}); return true; }
  if (video.srcObject) { // the old stream ended (for example the phone locked): start a new one
    for (const t of video.srcObject.getTracks()) t.stop();
    video.srcObject = null;
  }
  if (!navigator.mediaDevices?.getUserMedia) return false;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false,
    });
    video.srcObject = stream;
    await video.play();
    video.classList.add('on');
    return true;
  } catch (e) {
    console.warn('Camera unavailable:', e);
    if (video.srcObject) { for (const t of video.srcObject.getTracks()) t.stop(); video.srcObject = null; }
    return false;
  }
}

// ---------- aiming: motion sensors, drag, mouse, keys ----------
const aim = {
  sensors: false,
  yaw: 0, pitch: 0,            // used by drag / mouse / keys
  sensorQ: new THREE.Quaternion(),
  yawOffset: 0,                // recenters sensor aim and lets you drag-turn on top
  lastTurn: 0,                 // for gun sway
};
const qX = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // camera looks out the back of the phone
const zAxis = new THREE.Vector3(0, 0, 1);
const yAxis = new THREE.Vector3(0, 1, 0);
const tmpE = new THREE.Euler();
const tmpQ = new THREE.Quaternion();
const tmpV = new THREE.Vector3();
let lastOrient = null;

function screenAngle() {
  return (screen.orientation?.angle ?? window.orientation ?? 0) * D2R;
}
function onOrient(e) {
  if (e.alpha == null) return;
  lastOrient = e;
  if (!aim.sensors) { aim.sensors = true; recenter(); }
}
function sensorQuat(out) {
  const e = lastOrient;
  tmpE.set(e.beta * D2R, e.alpha * D2R, -e.gamma * D2R, 'YXZ');
  out.setFromEuler(tmpE);
  out.multiply(qX);
  out.multiply(tmpQ.setFromAxisAngle(zAxis, -screenAngle()));
  return out;
}
function recenter() {
  if (aim.sensors && lastOrient) {
    const q = sensorQuat(new THREE.Quaternion());
    tmpV.set(0, 0, -1).applyQuaternion(q);
    aim.yawOffset = -Math.atan2(-tmpV.x, -tmpV.z);
  } else {
    aim.pitch = 0;
  }
}
async function startSensors() {
  try {
    const DOE = window.DeviceOrientationEvent;
    if (DOE && typeof DOE.requestPermission === 'function') {
      const r = await DOE.requestPermission();   // iOS asks the player here
      if (r !== 'granted') return;
    }
    addEventListener('deviceorientation', onOrient);
  } catch (e) {
    console.warn('Motion sensors unavailable:', e);
  }
}

const smoothQ = new THREE.Quaternion();
let smoothInit = false;
function updateAim(dt) {
  const prevYaw = camera.rotation.y;
  if (aim.sensors && lastOrient) {
    sensorQuat(aim.sensorQ);
    tmpQ.setFromAxisAngle(yAxis, aim.yawOffset);
    const target = tmpQ.multiply(aim.sensorQ);
    if (!smoothInit) { smoothQ.copy(target); smoothInit = true; }
    smoothQ.slerp(target, 1 - Math.exp(-dt * 25)); // light smoothing of sensor jitter
    camera.quaternion.copy(smoothQ);
  } else {
    if (keys.size) {
      const s = 1.8 * dt;
      if (keys.has('ArrowLeft') || keys.has('a')) aim.yaw += s;
      if (keys.has('ArrowRight') || keys.has('d')) aim.yaw -= s;
      if (keys.has('ArrowUp') || keys.has('w')) aim.pitch += s;
      if (keys.has('ArrowDown') || keys.has('s')) aim.pitch -= s;
    }
    aim.pitch = THREE.MathUtils.clamp(aim.pitch, -1.2, 1.2);
    camera.rotation.set(aim.pitch, aim.yaw, 0);
  }
  let d = camera.rotation.y - prevYaw;
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  aim.lastTurn = THREE.MathUtils.lerp(aim.lastTurn, d / Math.max(dt, 1e-3), 0.2);
}

// Pointer input: tap to shoot, drag to look.
const keys = new Set();
let drag = null;
let locked = false;
canvas.addEventListener('pointerdown', (e) => {
  if (state !== 'play') return;
  // Holding down keeps firing with automatic guns.
  if (mode === 'tag') { pullTrigger(); return; } // in laser tag you aim by pointing the phone
  if (locked) { pullTrigger(); return; }
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false };
  if (aim.sensors) pullTrigger(); // with motion aim, a touch is always a shot
});
addEventListener('pointermove', (e) => {
  if (state !== 'play' || mode === 'tag') return;
  if (locked) {
    aim.yaw -= e.movementX * 0.0025 * settings.get('sens');
    aim.pitch -= e.movementY * 0.0025 * settings.get('sens');
    return;
  }
  if (!drag || drag.id !== e.pointerId) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  drag.x = e.clientX; drag.y = e.clientY;
  if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 8) drag.moved = true;
  const k = (camera.fov * D2R) / innerHeight * settings.get('sens');
  if (aim.sensors) {
    aim.yawOffset += dx * k; // drag to turn on top of motion aim
  } else {
    aim.yaw += dx * k;
    aim.pitch += dy * k;
  }
});
function pullTrigger() { triggerHeld = true; fire(); }
addEventListener('pointerup', (e) => {
  triggerHeld = false;
  if (!drag || drag.id !== e.pointerId) return;
  if (!drag.moved && !aim.sensors && state === 'play') fire();
  drag = null;
});
addEventListener('pointercancel', () => { drag = null; triggerHeld = false; });
document.addEventListener('pointerlockchange', () => {
  const was = locked;
  locked = document.pointerLockElement === canvas;
  if (was && !locked) pauseGame(); // Esc released the mouse
});

$('fire').addEventListener('pointerdown', (e) => {
  e.stopPropagation(); e.preventDefault();
  const f = $('fire'), r = document.createElement('i'); // ripple from the finger
  const box = f.getBoundingClientRect();
  r.className = 'ripple';
  r.style.left = (e.clientX - box.left) + 'px'; r.style.top = (e.clientY - box.top) + 'px';
  f.append(r);
  setTimeout(() => r.remove(), 500);
  pullTrigger();
});
$('weaponBtn').addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); });
$('weaponBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  initAudio();
  selectWeapon(WEAPONS[(WEAPONS.indexOf(weapon) + 1) % WEAPONS.length]);
  toast(`${weapon.name} · ${weapon.kind}`);
});
$('reloadBtn').addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); initAudio(); reload(); });
$('recal').addEventListener('click', (e) => { e.stopPropagation(); recenter(); toast('Recentered'); });
addEventListener('keydown', (e) => {
  if ((e.key === 'Escape' || e.key === 'p' || e.key === 'P') && mode === 'solo') {
    if (state === 'play') { pauseGame(); return; }
    if (state === 'paused' && !$('pause').hidden) { resumeGame(); return; }
  }
  if (state !== 'play') return;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (k === ' ') { e.preventDefault(); if (!e.repeat) pullTrigger(); return; }
  if (/^[1-9]$/.test(k) && WEAPONS[k - 1]) { selectWeapon(WEAPONS[k - 1]); return; }
  if (k === 'r') { reload(); return; }
  if (k === 'c') { recenter(); return; }
  keys.add(k);
});
addEventListener('keyup', (e) => { if (e.key === ' ') triggerHeld = false; });
addEventListener('keyup', (e) => keys.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key));
addEventListener('blur', () => { keys.clear(); triggerHeld = false; });

// ---------- enemies ----------
const TYPES = {
  drone: { hp: 24, speed: 1.15, size: 1, score: 100, body: 0x2bb3a3, trim: 0xf4f1e8, eye: 0xff3b2f },
  zip:   { hp: 24, speed: 2.1,  size: 0.75, score: 150, body: 0xffc83d, trim: 0x2b2f3a, eye: 0x2b8cff },
  brute: { hp: 90, speed: 0.6,  size: 1.6, score: 300, body: 0xd8433a, trim: 0x2b2f3a, eye: 0xffe14d },
  boss:  { hp: 700, speed: 0.32, size: 3.2, score: 2500, body: 0x3b2f63, trim: 0xd9d9e3, eye: 0xff2bd6, dmg: 60 },
};
function makeEnemyMesh(t) {
  const g = new THREE.Group();
  const s = t.size * 0.55;
  block(g, t.body, s, s * 0.8, s, 0, 0, 0);                         // core
  block(g, t.trim, s * 1.08, s * 0.18, s * 1.08, 0, s * 0.42, 0);   // cap
  block(g, t.eye, s * 0.4, s * 0.22, s * 0.08, 0, 0.02 * s, s * 0.52, t.eye); // glowing eye
  block(g, 0x16181f, s * 0.7, s * 0.12, s * 0.12, 0, -s * 0.38, s * 0.3); // jaw
  const rotors = [];
  for (const side of [-1, 1]) {
    block(g, t.trim, s * 0.5, s * 0.12, s * 0.16, side * s * 0.7, s * 0.1, 0); // arm
    const r = block(g, 0x16181f, s * 0.12, s * 0.5, s * 0.5, side * s * 1.0, s * 0.1, 0);
    rotors.push(r);
  }
  g.userData.rotors = rotors;
  if (t.hp >= 90) { // health bar over the big ones (added last: children[0] and [2] are core and eye)
    const w = s * 1.3;
    block(g, 0x111318, w + 0.04, s * 0.1 + 0.04, 0.01, 0, s * 0.8, 0.02, 0x111318);
    g.userData.bar = { fg: block(g, 0x3ee08f, w, s * 0.1, 0.012, 0, s * 0.8, 0.035, 0x3ee08f), w };
  }
  return g;
}

const enemies = [];
const enemyRoots = [];
function spawnEnemy(force) {
  let type = 'drone';
  const r = Math.random();
  if (force) type = force;
  else if (wave >= 2 && r < 0.12 + wave * 0.02) type = 'brute';
  else if (wave >= 3 && r > 0.72) type = 'zip';
  const t = TYPES[type];
  const mesh = makeEnemyMesh(t);
  // Spawn somewhere you have to turn to find, wider each wave.
  const spread = Math.min(Math.PI, 0.9 + wave * 0.35);
  const camYaw = Math.atan2(-tmpV.set(0, 0, -1).applyQuaternion(camera.quaternion).x, -tmpV.z);
  const yaw = camYaw + (Math.random() * 2 - 1) * spread;
  const pitch = (Math.random() * 0.5 - 0.12);
  const dist = type === 'boss' ? 19 : 11 + Math.random() * 4;
  mesh.position.set(-Math.sin(yaw) * Math.cos(pitch) * dist, Math.sin(pitch) * dist, -Math.cos(yaw) * Math.cos(pitch) * dist);
  mesh.scale.setScalar(0.01);
  scene.add(mesh);
  const e = { mesh, type, t, hp: t.hp, age: 0, phase: Math.random() * 6.28, hitT: 0 };
  mesh.userData.enemy = e;
  enemies.push(e);
  enemyRoots.push(mesh);
  if (type === 'boss') { $('bossbar').hidden = false; document.body.classList.add('boss'); updateBossBar(e); }
}
function updateBossBar(e) {
  $('bossfill').style.width = Math.max(0, e.hp / e.t.hp) * 100 + '%';
}
function removeEnemy(e) {
  scene.remove(e.mesh);
  if (e.type === 'boss') { $('bossbar').hidden = true; document.body.classList.remove('boss'); }
  const i = enemies.indexOf(e);
  if (i >= 0) { enemies.splice(i, 1); enemyRoots.splice(i, 1); }
}

// ---------- pickups (solo) ----------
// Downed drones sometimes drop a crate. Shoot it to collect it.
const PICKUPS = {
  med:   { label: '+30 health', sub: 'Med kit', body: 0xf4f1e8, mark: 0x2fd27a },
  power: { label: 'Double damage', sub: '10 seconds', body: 0x2b2f3a, mark: 0xff5a36 },
  slow:  { label: 'Slow motion', sub: 'Drones slowed for 7 seconds', body: 0x2b2f3a, mark: 0x4db8ff },
};
const PICKUP_LIFE = 9;
const pickups = [];
const pickupRoots = [];
let powerT = 0, slowT = 0;
const haloMats = new Map();
function makePickupMesh(t) {
  const g = new THREE.Group();
  if (!haloMats.has(t.mark)) {
    haloMats.set(t.mark, new THREE.SpriteMaterial({ map: flashTex, color: t.mark, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.7 }));
  }
  const halo = new THREE.Sprite(haloMats.get(t.mark));
  halo.scale.setScalar(1.6);
  g.userData.halo = halo;
  g.add(halo);
  block(g, t.body, 0.5, 0.5, 0.5, 0, 0, 0);
  // a glowing plus on every face
  for (const [a, b, c] of [[0.36, 0.12, 0.53], [0.12, 0.36, 0.53], [0.53, 0.12, 0.36], [0.53, 0.36, 0.12], [0.12, 0.53, 0.36], [0.36, 0.53, 0.12]]) {
    block(g, t.mark, a, b, c, 0, 0, 0, t.mark);
  }
  return g;
}
function dropPickup(pos, enemyType) {
  if (pickups.length >= 2) return;
  const chance = enemyType === 'brute' ? 0.45 : hp < 40 ? 0.22 : 0.1;
  if (Math.random() > chance) return;
  const r = Math.random();
  const kind = hp < 60 && r < 0.6 ? 'med' : r < 0.4 ? 'power' : r < 0.7 ? 'slow' : 'med';
  const t = PICKUPS[kind];
  const mesh = makePickupMesh(t);
  mesh.position.copy(pos);
  mesh.scale.setScalar(0.01);
  scene.add(mesh);
  const p = { mesh, kind, t, age: 0, y: pos.y };
  mesh.userData.pickup = p;
  pickups.push(p);
  pickupRoots.push(mesh);
}
function removePickup(p) {
  scene.remove(p.mesh);
  const i = pickups.indexOf(p);
  if (i >= 0) { pickups.splice(i, 1); pickupRoots.splice(i, 1); }
}
function collect(p) {
  removePickup(p);
  burst(p.mesh.position, p.t.mark, 14, 4);
  {
    const q = tmpV.copy(p.mesh.position).project(camera);
    const px = (q.x + 1) / 2 * innerWidth, py = (1 - q.y) / 2 * innerHeight;
    const col = '#' + new THREE.Color(p.t.mark).getHexString();
    fxRing(px, py, col, 1.4);
    sparkle(px, py, col);
  }
  if (p.kind === 'med') hp = Math.min(100, hp + 30);
  if (p.kind === 'power') powerT = 10;
  if (p.kind === 'slow') slowT = 7;
  callout(p.t.label, p.t.sub);
  buzz([20, 30, 20]);
  challenge('pickups');
  updateHud();
}
function updatePickups(dt, time) {
  for (const p of [...pickups]) {
    p.age += dt;
    const m = p.mesh;
    m.scale.setScalar(Math.min(1, p.age * 3));
    m.rotation.y += dt * 1.6;
    m.rotation.x = Math.sin(time * 1.3) * 0.3;
    m.position.y = p.y + Math.sin(time * 2.2) * 0.15;
    m.userData.halo.scale.setScalar(1.4 + Math.sin(time * 5) * 0.25); // pulsing glow
    m.userData.halo.material.rotation = time;
    // blink for the last few seconds
    m.visible = p.age < PICKUP_LIFE - 2.5 || Math.floor(p.age * 8) % 2 === 0;
    if (p.age > PICKUP_LIFE) removePickup(p);
  }
  if (powerT > 0) powerT = Math.max(0, powerT - dt);
  if (slowT > 0) slowT = Math.max(0, slowT - dt);
  renderBuffs();
}
let buffKey = '';
function renderBuffs() {
  const list = [];
  if (powerT > 0) list.push(['power', `2x damage ${Math.ceil(powerT)}`]);
  if (slowT > 0) list.push(['slow', `Slow-mo ${Math.ceil(slowT)}`]);
  const key = list.map((b) => b[1]).join('|');
  if (key === buffKey) return;
  buffKey = key;
  $('buffs').innerHTML = list.map(([k, t]) => `<span class="buff ${k}">${t}</span>`).join('');
}
function clearPickups() {
  for (const p of [...pickups]) removePickup(p);
  powerT = 0; slowT = 0;
  renderBuffs();
}

// ---------- voxel debris ----------
const debris = [];
function burst(pos, color, n, power) {
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(boxGeo, mat(color));
    const s = 0.08 + Math.random() * 0.12;
    m.scale.setScalar(s);
    m.position.copy(pos);
    scene.add(m);
    debris.push({
      m, s, life: 0.6 + Math.random() * 0.5, age: 0,
      v: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.2, Math.random() - 0.5).normalize().multiplyScalar(power * (0.5 + Math.random())),
      spin: new THREE.Vector3(Math.random() * 10, Math.random() * 10, 0),
    });
  }
}
function updateDebris(dt) {
  for (let i = debris.length - 1; i >= 0; i--) {
    const d = debris[i];
    d.age += dt;
    d.v.y -= 9 * dt;
    d.m.position.addScaledVector(d.v, dt);
    d.m.rotation.x += d.spin.x * dt; d.m.rotation.y += d.spin.y * dt;
    d.m.scale.setScalar(d.s * Math.max(0, 1 - d.age / d.life));
    if (d.age >= d.life) { scene.remove(d.m); debris.splice(i, 1); }
  }
}

// ---------- tracer ----------
const tracerGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
const tracer = new THREE.Line(tracerGeo, new THREE.LineBasicMaterial({ color: 0xffe08a, transparent: true }));
tracer.frustumCulled = false;
tracer.visible = false;
scene.add(tracer);
let tracerT = 0;

// ---------- game state ----------
let state = 'menu';
let mode = 'solo'; // 'solo' (drones) or 'tag' (real players)
const setMode = (m) => {
  mode = m;
  document.body.classList.toggle('mode-tag', m === 'tag');
  document.body.classList.toggle('mode-solo', m !== 'tag');
};
setMode('solo');
let score = 0, wave = 1, hp = 100, ammo = weapon.mag, reloading = 0, kills = 0, killsNeeded = 0;
let spawnT = 0, combo = 0, comboT = 0, recoil = 0, best = 0;
try { best = +localStorage.getItem('camshooter.best') || 0; } catch { /* storage blocked */ }
$('best').textContent = best;

const ray = new THREE.Raycaster();
const center = new THREE.Vector2(0, 0);

function fire() {
  if (state !== 'play') return;
  initAudio();
  if (reloading > 0 || switching > 0 || fireCooldown > 0) return;
  if (ammo <= 0) { sfx.empty(); triggerHeld = false; bumpEl($('ammo').parentElement); reload(); return; }
  ammo--;
  fireCooldown = 60 / weapon.rpm;
  recoil = 1;
  sfx.shot(weapon);
  buzz(weapon.sound === 'sniper' ? 40 : 12);
  ejectShell();
  flashMesh.visible = true;
  flashMesh.material.rotation = Math.random() * Math.PI;
  flashMesh.scale.setScalar((0.11 + Math.random() * 0.05) * (weapon.sound === 'sniper' ? 1.7 : weapon.sound === 'pistol' ? 0.7 : 1));
  spread = Math.min(1, spread + (weapon.auto ? 0.22 : 0.6));
  stats.shots++;

  if (mode === 'tag') {
    tag.shoot(weapon);
    if (ammo === 0) setTimeout(reload, 250);
    updateHud();
    return;
  }

  camera.updateMatrixWorld();
  ray.setFromCamera(center, camera);
  const hits = ray.intersectObjects(pickups.length ? [...enemyRoots, ...pickupRoots] : enemyRoots, true);
  // the tracer starts at the muzzle as you see it on screen
  gun.updateMatrixWorld();
  const mz = flashLight.getWorldPosition(new THREE.Vector3()).project(gunCam);
  const start = new THREE.Vector3(mz.x, mz.y, 0.6).unproject(camera);
  let end;
  if (hits.length) {
    end = hits[0].point;
    let o = hits[0].object;
    while (o && !o.userData.enemy && !o.userData.pickup) o = o.parent;
    if (o?.userData.pickup) collect(o.userData.pickup);
    else if (o) damage(o.userData.enemy, end, hits[0].object === o.children[2]); // the glowing eye is the weak spot
  } else {
    end = ray.ray.at(30, new THREE.Vector3());
  }
  const p = tracerGeo.attributes.position;
  p.setXYZ(0, start.x, start.y, start.z);
  p.setXYZ(1, end.x, end.y, end.z);
  p.needsUpdate = true;
  tracer.visible = true;
  tracerT = 0.06;
  if (ammo === 0) setTimeout(reload, 250);
  updateHud();
}

function damage(e, point, head = false) {
  const dmg = (head ? weapon.head : weapon.body) * (powerT > 0 ? 2 : 1);
  e.hp -= dmg;
  e.hitT = 0.12;
  sfx.hit();
  burst(point, e.t.body, 3, 2);
  const sp = tmpV.copy(point).project(camera);
  const killed = e.hp <= 0;
  const bar = e.mesh.userData.bar;
  if (bar) {
    const k = Math.max(0, e.hp / e.t.hp);
    bar.fg.scale.x = Math.max(0.001, bar.w * k);
    bar.fg.position.x = -bar.w * (1 - k) / 2;
    bar.fg.material = k < 0.35 ? mat(0xff4d2e, 0xff4d2e) : mat(0x3ee08f, 0x3ee08f);
  }
  if (e.type === 'boss') updateBossBar(e);
  if (head) challenge('heads');
  if (killed) {
    challenge('kills');
    if (e.type === 'brute') challenge('brutes');
    challenge(weapon.id);
  }
  feedback.hit(killed ? 'kill' : head ? 'head' : 'hit', dmg,
    (sp.x + 1) / 2 * innerWidth, (1 - sp.y) / 2 * innerHeight);
  if (killed) {
    combo = comboT > 0 ? combo + 1 : 1;
    comboT = 2.2;
    const mult = Math.min(combo, 5);
    score += e.t.score * mult;
    kills++;
    sfx.boom();
    buzz(30);
    burst(e.mesh.position, e.t.body, 18 * e.t.size, 5);
    burst(e.mesh.position, e.t.trim, 8 * e.t.size, 4);
    const ex = (sp.x + 1) / 2 * innerWidth, ey = (1 - sp.y) / 2 * innerHeight;
    fxPop(`+${e.t.score * mult}`, ex, ey, mult > 1 ? 'score big' : 'score');
    fxRing(ex, ey, '#' + new THREE.Color(e.t.eye).getHexString(), e.t.size);
    fxShake(e.type === 'boss' ? 3 : e.type === 'brute' ? 1.6 : 0.7);
    if (e.type === 'boss') confetti(120);
    dropPickup(e.mesh.position, e.type);
    removeEnemy(e);
    const c = $('combo');
    c.textContent = mult > 1 ? `Combo x${mult}` : '';
    c.classList.toggle('on', mult > 1);
    if (mult > 1) { c.classList.remove('bump'); void c.offsetWidth; c.classList.add('bump'); }
    if (kills >= killsNeeded) nextWave();
  }
  updateHud();
}

let reloadId = 0;
const RING = 2 * Math.PI * 44; // reload ring circumference (svg units)
function reloadDone() {
  const ring = $('rring');
  ring.classList.add('done');
  $('rlabel').textContent = 'Reloaded';
  const a = $('ammo').parentElement;
  a.classList.remove('pop'); void a.offsetWidth; a.classList.add('pop');
  setTimeout(() => { ring.classList.remove('on', 'done'); $('rlabel').textContent = 'Reloading'; }, 450);
}
function cancelReloadUi() {
  reloadId++;
  $('rring').classList.remove('on', 'done');
}
function reload() {
  if (reloading > 0 || ammo === weapon.mag || state !== 'play') return;
  reloading = weapon.reload;
  sfx.reload(weapon);
  // a little haptic tick as the magazine seats and the bolt goes home
  const id = ++reloadId;
  for (const [kind, t] of weapon.steps) {
    if (kind !== 'out') setTimeout(() => { if (reloadId === id && reloading > 0) buzz(kind === 'in' ? 18 : 25); }, t * weapon.reload * 1000);
  }
  $('ammo').parentElement.classList.add('reload');
  $('rring').classList.add('on');
  updateHud();
}

/** A red arc around the crosshair pointing to where the hit came from (top = in front). */
const dirV = new THREE.Vector3();
function showHitFrom(pos) {
  camera.updateMatrixWorld();
  dirV.copy(pos).applyMatrix4(camera.matrixWorldInverse);
  const a = Math.atan2(dirV.x, -dirV.z);
  const el = document.createElement('i');
  el.style.transform = `rotate(${a}rad)`;
  $('dmgdir').append(el);
  setTimeout(() => el.remove(), 1100);
}
function hurt(amount) {
  hp = Math.max(0, hp - amount);
  sfx.hurt();
  buzz([60, 40, 60]);
  const f = $('flash');
  f.classList.add('hit');
  setTimeout(() => f.classList.remove('hit'), 60);
  fxShake(amount >= 30 ? 3 : 2);
  updateHud();
  if (hp <= 0) gameOver();
}

let toastTimer = 0;
function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('on'), 1300);
}

function nextWave() {
  wave++;
  kills = 0;
  killsNeeded = 5 + wave * 3;
  hp = Math.min(100, hp + 15);
  challenge('wave', wave);
  if (wave % 5 === 0) {
    spawnEnemy('boss');
    callout(`Boss wave ${wave}`, 'The mothership is coming · aim for its eye');
    return updateHud();
  }
  const news = { 2: 'Brutes incoming', 3: 'Fast zips incoming' }[wave];
  callout(`Wave ${wave}`, news ? `${news} · +15 health` : '+15 health');
  updateHud();
}

let shownScore = 0, shownWave = 1, rollRaf = 0;
function bumpEl(el) { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
/** The score counts up to its new value instead of jumping. */
function rollScore() {
  cancelAnimationFrame(rollRaf);
  if (score < shownScore || reduceMotion) { shownScore = score; $('score').textContent = score; return; }
  const from = shownScore, to = score, t0 = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - t0) / 450);
    shownScore = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3)));
    $('score').textContent = shownScore;
    if (k < 1) rollRaf = requestAnimationFrame(step);
  };
  rollRaf = requestAnimationFrame(step);
  bumpEl($('score'));
}
function updateHud() {
  if (score !== shownScore) rollScore();
  if (wave !== shownWave) { shownWave = wave; bumpEl($('wave')); }
  $('wave').textContent = wave;
  $('ammo').textContent = reloading > 0 ? '•••' : ammo;
  $('magSize').textContent = '/ ' + weapon.mag;
  $('ammo').parentElement.classList.toggle('low', reloading <= 0 && ammo <= Math.ceil(weapon.mag / 5));
  $('reloadBtn').classList.toggle('nudge', reloading <= 0 && ammo <= Math.ceil(weapon.mag / 5));
  if (reloading <= 0) $('reloadBar').style.width = (ammo / weapon.mag * 100) + '%';
  if (mode === 'tag') return; // laser tag draws its own health
  const bar = $('hp');
  bar.style.width = hp + '%';
  $('hpTrail').style.width = hp + '%'; // lags behind, so you see the chunk you lost
  bar.classList.toggle('low', hp <= 35);
  setLowHealth(hp);
}

function resetGame() {
  for (const e of [...enemies]) removeEnemy(e);
  clearPickups();
  resetStats();
  score = 0; shownScore = 0; wave = 1; shownWave = 1; $('score').textContent = 0; hp = 100; ammo = weapon.mag; reloading = 0; sfx.stopReload(); cancelReloadUi(); kills = 0; killsNeeded = 8;
  spawnT = 1.2; combo = 0; comboT = 0;
  updateHud();
}

/** Keeps the screen from dimming while a game is on. Best effort: not every browser has it. */
let wakeLock = null, wantAwake = false;
async function keepAwake(on) {
  wantAwake = on;
  try {
    if (on && !wakeLock && navigator.wakeLock && !document.hidden) {
      const l = await navigator.wakeLock.request('screen');
      if (!wantAwake) { l.release().catch(() => {}); return; }
      wakeLock = l;
      l.addEventListener('release', () => { if (wakeLock === l) wakeLock = null; });
    } else if (!on && wakeLock) {
      const l = wakeLock; wakeLock = null;
      await l.release();
    }
  } catch { /* not allowed or not supported */ }
}
// the browser drops the lock when the app is hidden; take it again on return
document.addEventListener('visibilitychange', () => { if (!document.hidden && wantAwake) keepAwake(true); });

function gameOver() {
  state = 'over';
  keepAwake(false);
  setLowHealth(0);
  if (document.pointerLockElement) document.exitPointerLock?.();
  const runs = saveRun();
  $('topRuns').innerHTML = runs.list.map((r, i) =>
    `<li${i === runs.mine ? ' class="me"' : ''}><span>${i + 1}</span><b>${r.score}</b><small>Wave ${r.wave} · ${r.gun}</small></li>`).join('');
  if (score > best && best > 0) { callout('New best!', `${score} points`); confetti(140); }
  if (score > best) {
    best = score;
    try { localStorage.setItem('camshooter.best', best); } catch { /* storage blocked */ }
  }
  $('best').textContent = best;
  $('final').textContent = score;
  $('soloStats').innerHTML = statsHtml();
  $('finalWave').textContent = wave;
  recordCareer({ soloGames: 1, soloKills: stats.kills, bestWave: wave, shots: stats.shots, hits: stats.hits, heads: stats.heads });
  $('soloXp').innerHTML = awardXp((stats.kills * 10 + stats.heads * 5 + (wave - 1) * 50) * diff().xp);
  $('hud').hidden = true;
  $('over').hidden = false;
}

/** Keeps the top 5 solo runs on this phone; returns them and where this run landed (-1 if not in). */
function saveRun() {
  let list = [];
  try { list = JSON.parse(localStorage.getItem('camshooter.runs') || '[]'); } catch { /* storage blocked */ }
  if (!Array.isArray(list)) list = [];
  const run = { score, wave, gun: weapon.name, at: Date.now() };
  list.push(run);
  list.sort((a, b) => b.score - a.score || a.at - b.at);
  list = list.slice(0, 5);
  try { localStorage.setItem('camshooter.runs', JSON.stringify(list)); } catch { /* storage blocked */ }
  return { list, mine: list.indexOf(run) };
}

/** Captures the mouse for aiming. Never waited on: some browsers leave the request pending. */
function lockPointer() {
  try { Promise.resolve(canvas.requestPointerLock?.()).catch(() => {}); } catch { /* drag to aim instead */ }
}

// ---------- start ----------
let booted = false;
async function begin(e) {
  const btn = e.currentTarget;
  btn.disabled = true;
  setMode('solo');
  $('hpLabel').textContent = 'Health';
  initAudio();
  if (!booted) {
    booted = true;
    // Ask for motion first: iOS only allows the prompt straight from a tap.
    const sensorsAsked = startSensors();
    hasCamera = await startCamera();
    await sensorsAsked;
    if (!hasCamera) buildRoom();
    else renderer.setClearColor(0x000000, 0); // let the camera feed show through
  }
  const isMouse = matchMedia('(pointer: fine)').matches;
  const tipsFirst = !tipsSeen('solo');
  // with tips up the mouse stays free to close them; it is captured once they close
  if (isMouse && !aim.sensors && !tipsFirst) lockPointer();
  resetGame();
  recenter();
  $('menu').hidden = true;
  $('over').hidden = true;
  $('hud').hidden = false;
  state = 'play';
  keepAwake(true);
  btn.disabled = false;
  if (showTips('solo', isMouse)) {
    state = 'paused';
    if (document.pointerLockElement) document.exitPointerLock?.(); // free the mouse to close the tips
    await tipsClosed();
    if (state !== 'paused' || mode !== 'solo') return;
    if (isMouse && !aim.sensors) lockPointer();
    timer.update(performance.now());
    state = 'play';
  }
  callout('Wave 1', hasCamera ? 'Look around for drones' : 'Practice room');
  setTimeout(() => {
    if (state === 'play' && !aim.sensors) toast(isMouse ? 'Move mouse or drag to aim' : 'Drag to aim, tap to shoot');
  }, 1500);
}
$('start').addEventListener('click', begin);
$('again').addEventListener('click', begin);
/** Opens the share sheet with a line of text and the game link, or copies them where there is no share sheet. */
async function shareText(text) {
  const web = /^https?:$/.test(location.protocol) && !/^(localhost|127\.0\.0\.1|capacitor)$/.test(location.hostname) && !window.Capacitor?.isNativePlatform?.();
  const url = web ? location.origin + location.pathname : 'https://jenilbhikadiya.github.io/camera-shooter/';
  try {
    if (navigator.share) { await navigator.share({ title: 'Camera Shooter', text, url }); return; }
  } catch (e) { if (e?.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(`${text} ${url}`); toast('Copied, paste it anywhere'); }
  catch { toast(text); }
}
$('shareScore').addEventListener('click', () => shareText(`I scored ${score} and reached wave ${wave} in Camera Shooter. Can you beat it?`));

// ---------- first-run tips ----------
// The first time you play each mode, label the controls once.
let tipsDone = null;
let closeTipsNow = null;
function closeTips() { if (closeTipsNow) closeTipsNow(); else $('tips').hidden = true; }
function tipsClosed() { return new Promise((ok) => { tipsDone = ok; }); }
function tipsSeen(kind) {
  try { return !!localStorage.getItem('camshooter.tips.' + kind); } catch { return true; }
}
function showTips(kind, isMouse = false) {
  const key = 'camshooter.tips.' + kind;
  try { if (localStorage.getItem(key)) return false; localStorage.setItem(key, '1'); } catch { return false; }
  const box = $('tips');
  const lines = kind === 'solo'
    ? [isMouse ? 'Move the mouse to aim, click or Space to shoot.' : 'Move your phone to aim (or drag), tap to shoot.',
       'Stop the drones before they reach you. Red arrows point to drones off screen.',
       'Shoot the glowing crates they drop for health and power-ups.']
    : ['Point your phone at another player and fire. Headshots do more damage.',
       'Brackets show who the camera sees, with their name and health.',
       'Keep moving: they are aiming at you too.'];
  box.innerHTML = `<div class="tips-card"><b>${kind === 'solo' ? 'How to play' : 'Laser tag'}</b>${lines.map((l) => `<p>${l}</p>`).join('')}<span>Tap anywhere to start</span></div>`;
  const labels = [['fire', 'Hold to fire'], ['reloadBtn', 'Reload'], ['weaponBtn', 'Switch gun'], ['scopeBtn', 'Scope'], [kind === 'solo' ? 'pauseBtn' : 'leaveGame', kind === 'solo' ? 'Pause' : 'Leave']];
  box.hidden = false;
  const placed = [];
  for (const [id, text] of labels) {
    const r = $(id).getBoundingClientRect();
    if (!r.width) continue;
    const t = document.createElement('i');
    t.textContent = text;
    const top = r.top > innerHeight / 2;
    t.className = top ? 'up' : 'down';
    t.style.left = Math.min(innerWidth - 70, Math.max(70, r.left + r.width / 2)) + 'px';
    let y = top ? r.top - 8 : r.bottom + 8;
    t.style.top = y + 'px';
    box.append(t);
    // stack labels that would overlap one already placed
    for (let n = 0; n < 4; n++) {
      const me = t.getBoundingClientRect();
      const hit = placed.some((o) => me.left < o.right + 4 && me.right > o.left - 4 && me.top < o.bottom + 4 && me.bottom > o.top - 4);
      if (!hit) break;
      y += top ? -(me.height + 6) : me.height + 6;
      t.style.top = y + 'px';
    }
    placed.push(t.getBoundingClientRect());
  }
  const close = () => {
    closeTipsNow = null;
    box.hidden = true;
    box.removeEventListener('pointerdown', close);
    clearTimeout(auto);
    tipsDone?.(); tipsDone = null;
  };
  closeTipsNow = close;
  // laser tag keeps running underneath, so the tips close on their own there
  const auto = kind === 'tag' ? setTimeout(close, 7000) : 0;
  setTimeout(() => box.addEventListener('pointerdown', close), 300);
  return true;
}

// ---------- pause (solo) ----------
function pauseGame() {
  if (state !== 'play' || mode !== 'solo') return;
  state = 'paused';
  triggerHeld = false; keys.clear(); drag = null;
  setScope(false);
  if (document.pointerLockElement) document.exitPointerLock?.();
  $('pScore').textContent = score;
  $('pWave').textContent = wave;
  $('pause').hidden = false;
}
async function resumeGame() {
  if (state !== 'paused' || mode !== 'solo') return;
  $('pause').hidden = true;
  $('settings').hidden = true;
  if (matchMedia('(pointer: fine)').matches && !aim.sensors) {
    lockPointer();
  }
  timer.update(performance.now()); // don't count the pause as one long frame
  state = 'play';
}
function quitToMenu() {
  closeTips();
  for (const e of [...enemies]) removeEnemy(e);
  clearPickups();
  setLowHealth(0);
  sfx.stopReload(); cancelReloadUi(); reloading = 0;
  state = 'menu';
  keepAwake(false);
  for (const id of ['pause', 'over', 'hud', 'settings']) $(id).hidden = true;
  $('best').textContent = best;
  $('menu').hidden = false;
}
$('pauseBtn').addEventListener('click', (e) => { e.stopPropagation(); pauseGame(); });
$('resume').addEventListener('click', resumeGame);
$('restart').addEventListener('click', (e) => { $('pause').hidden = true; begin(e); });
$('quit').addEventListener('click', quitToMenu);
$('overMenu').addEventListener('click', quitToMenu);
$('pauseSettings').addEventListener('click', () => { openSettings('pause'); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { pauseGame(); return; }
  // back from the background: phones may have paused or stopped the camera, so resume or restart it
  if (hasCamera) startCamera().then((ok) => { if (!ok) toast('Camera stopped. Reopen the game to turn it back on.'); });
});

// Tell the player up front what this browser can do.
{
  const note = $('note');
  const secure = window.isSecureContext;
  if (!secure) note.textContent = 'Open this page over https to use your camera. Until then you play in a practice room.';
  else if (!navigator.mediaDevices?.getUserMedia) note.textContent = 'No camera on this device, so you play in a practice room.';
  else note.textContent = 'Allow camera and motion when asked. If they are blocked, you play in a practice room.';
}

// ---------- off-screen arrows ----------
const arrowBox = $('arrows');
const arrowEls = [];
function updateArrows() {
  const w = innerWidth, h = innerHeight;
  let n = 0;
  for (const e of enemies) {
    tmpV.copy(e.mesh.position).project(camera);
    const behind = tmpV.z > 1;
    let x = tmpV.x, y = tmpV.y;
    if (!behind && Math.abs(x) < 0.95 && Math.abs(y) < 0.95) continue;
    if (behind) { x = -x; y = -y; }
    const a = Math.atan2(y, x);
    const m = Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
    const ex = Math.cos(a) / m, ey = Math.sin(a) / m;
    const px = (ex * 0.88 + 1) / 2 * w, py = (1 - (ey * 0.82 + 1) / 2) * h;
    let el = arrowEls[n];
    if (!el) { el = document.createElement('i'); arrowBox.appendChild(el); arrowEls.push(el); }
    el.style.display = '';
    el.style.left = px + 'px';
    el.style.top = py + 'px';
    el.style.transform = `rotate(${-a + Math.PI / 2}rad)`;
    if (++n >= 10) break;
  }
  for (let i = n; i < arrowEls.length; i++) arrowEls[i].style.display = 'none';
}

// ---------- hit feedback, scope, low health ----------
let spread = 0;
// Your numbers for this round / run, shown on the end screens.
const stats = { shots: 0, hits: 0, heads: 0, dmg: 0, kills: 0 };
function resetStats() { Object.assign(stats, { shots: 0, hits: 0, heads: 0, dmg: 0, kills: 0 }); }
function statsHtml() {
  const acc = stats.shots ? Math.round((stats.hits / stats.shots) * 100) : 0;
  return [[acc + '%', 'Accuracy'], [stats.kills, 'Kills'], [stats.heads, 'Headshots'], [stats.dmg, 'Damage']]
    .map(([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`).join('');
}
let calloutTimer = 0;
function callout(text, sub = '') {
  const c = $('callout');
  c.innerHTML = '';
  c.append(text);
  if (sub) { const s = document.createElement('small'); s.textContent = sub; c.append(s); }
  c.classList.remove('on'); void c.offsetWidth; c.classList.add('on');
  tone(523, 1046, 0.18, 'triangle', 0.14);
  setTimeout(() => tone(784, 1568, 0.22, 'triangle', 0.12), 120);
  clearTimeout(calloutTimer);
}
/** Adds a line to the kill feed: killer [gun] victim. */
function feedLine(killer, gunName, victim, head, mine) {
  const d = document.createElement('div');
  if (mine) d.className = 'me';
  const a = document.createElement('span'); a.textContent = killer;
  const g = document.createElement('em'); g.textContent = gunName + (head ? ' ◎' : '');
  if (head) g.classList.add('hs');
  const v = document.createElement('span'); v.textContent = victim;
  d.append(a, g, v);
  const feed = $('feed');
  feed.prepend(d);
  while (feed.children.length > 4) feed.lastChild.remove();
  setTimeout(() => d.classList.add('gone'), 4000);
  setTimeout(() => d.remove(), 4500);
}
// ---------- juicy little effects (DOM, cheap) ----------
const easeOutBack = (t) => 1 + 2.7 * Math.pow(t - 1, 3) + 1.7 * Math.pow(t - 1, 2);
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
function fxPop(text, x, y, cls = '') {
  const b = document.createElement('b');
  b.className = 'pop ' + cls;
  b.textContent = text;
  b.style.left = x + 'px'; b.style.top = y + 'px';
  $('fx').append(b);
  setTimeout(() => b.remove(), 1100);
}
function fxRing(x, y, color, size = 1) {
  const r = document.createElement('i');
  r.className = 'ring';
  r.style.left = x + 'px'; r.style.top = y + 'px';
  r.style.setProperty('--c', color);
  r.style.setProperty('--s', size);
  $('fx').append(r);
  setTimeout(() => r.remove(), 650);
}
function fxShake(strength = 1) {
  if (reduceMotion) return;
  const b = document.body;
  b.style.setProperty('--shake', (strength * 4) + 'px');
  b.classList.remove('shake'); void b.offsetWidth; b.classList.add('shake');
}
function sparkle(x, y, color) {
  for (let i = 0; i < 12; i++) {
    const s = document.createElement('i');
    s.className = 'spark';
    const a = (i / 12) * Math.PI * 2 + Math.random() * 0.4, d = 50 + Math.random() * 50;
    s.style.left = x + 'px'; s.style.top = y + 'px';
    s.style.setProperty('--dx', Math.cos(a) * d + 'px');
    s.style.setProperty('--dy', Math.sin(a) * d + 'px');
    s.style.setProperty('--c', color);
    $('fx').append(s);
    setTimeout(() => s.remove(), 700);
  }
}
const CONFETTI = ['#ff4d2e', '#ffd23f', '#3ee08f', '#3fd8ff', '#ff5fa2', '#ffffff'];
function confetti(n = 100) {
  if (reduceMotion) return;
  const box = $('confetti');
  for (let i = 0; i < n; i++) {
    const c = document.createElement('i');
    c.style.left = (Math.random() * 100) + '%';
    c.style.background = CONFETTI[i % CONFETTI.length];
    c.style.setProperty('--dx', ((Math.random() - 0.5) * 200) + 'px');
    c.style.setProperty('--r', ((Math.random() - 0.5) * 1440) + 'deg');
    c.style.animationDelay = (Math.random() * 0.5) + 's';
    c.style.animationDuration = (1.6 + Math.random() * 1.2) + 's';
    c.style.width = (6 + Math.random() * 6) + 'px';
    c.style.height = (8 + Math.random() * 8) + 'px';
    box.append(c);
    setTimeout(() => c.remove(), 3400);
  }
}

const feedback = {
  /** X hit marker at the crosshair plus a floating damage number. */
  hit(kind, dmg, x = innerWidth / 2, y = innerHeight / 2) {
    stats.hits++; stats.dmg += dmg;
    if (kind === 'head') stats.heads++;
    if (kind === 'kill') stats.kills++;
    const hx = $('hitx');
    hx.className = '';
    void hx.offsetWidth;
    hx.className = 'on ' + kind;
    const b = document.createElement('b');
    b.className = kind;
    b.textContent = kind === 'kill' ? `−${dmg} ✕` : kind === 'head' ? `−${dmg} headshot` : `−${dmg}`;
    b.style.left = (x + (Math.random() - 0.5) * 30) + 'px';
    b.style.top = (y - 30) + 'px';
    $('dmgs').appendChild(b);
    setTimeout(() => b.remove(), 800);
  },
};
let scoped = false;
function setScope(on) {
  on = !!on && !!weapon.scope && state === 'play' && reloading <= 0;
  if (on === scoped) return;
  scoped = on;
  document.body.classList.toggle('scoped', on);
  document.documentElement.style.setProperty('--zoom', weapon.scope || 1);
  camera.zoom = on ? weapon.scope : 1;
  camera.updateProjectionMatrix();
  gun.visible = !on;
  if (on) sample('bolt', { vol: 0.25, rate: 1.6 });
}
$('scopeBtn').addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); initAudio(); setScope(!scoped); });
let lowHealth = false, beatT = 0;
function setLowHealth(h) {
  const low = h > 0 && h <= 35;
  if (low === lowHealth) return;
  lowHealth = low;
  document.body.classList.toggle('lowhp', low);
}
function updateFeel(dt) {
  spread = Math.max(0, spread - dt * (weapon.auto ? 3.5 : 2.5));
  $('cross').style.setProperty('--s', spread.toFixed(3));
  document.body.classList.toggle('has-scope', !!weapon.scope && state === 'play');
  if (scoped && (state !== 'play' || reloading > 0 || !weapon.scope)) setScope(false);
  if (lowHealth && state === 'play') { // heartbeat
    beatT -= dt;
    if (beatT <= 0) {
      beatT = 1;
      tone(70, 45, 0.12, 'sine', 0.5);
      setTimeout(() => tone(65, 40, 0.1, 'sine', 0.35), 180);
    }
  }
}

// ---------- reload animation ----------
// The pose follows the gun's reload steps (weapons.js), so the motion lands on
// the same beats as the recorded sounds: tilt in, magazine out, new magazine
// slapped in, bolt / slide racked, back to the shoulder.
const REST_POSE = { dx: 0, dy: 0, dz: 0, pitch: 0, yaw: 0, roll: 0, mag: 0, bolt: 0, shake: 0 };
const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const bump = (t, at, w) => Math.max(0, 1 - Math.abs(t - at) / w); // short spike around `at`
function reloadPose(w, t) {
  const into = smooth(t / 0.14), back = 1 - smooth((t - 0.86) / 0.14);
  const hold = Math.min(into, back);
  const p = { ...REST_POSE };
  const isPistol = w.sound === 'pistol';
  p.roll = hold * (isPistol ? 0.45 : 0.8);
  p.pitch = hold * (isPistol ? 0.35 : 0.25);
  p.yaw = -hold * 0.1;
  p.dx = -hold * 0.03;
  p.dy = -hold * 0.04;
  let outAt = 0.14, inAt = 0.56;
  for (const [kind, at] of w.steps) {
    if (kind === 'out') {
      outAt = at;
      p.pitch -= bump(t, at, 0.06) * 0.1;   // tug the magazine out
      p.dy -= bump(t, at, 0.06) * 0.015;
    } else if (kind === 'in') {
      inAt = at;
      p.pitch += bump(t, at, 0.05) * 0.18;  // slap it home
      p.dy += bump(t, at, 0.05) * 0.03;
      p.shake = Math.max(p.shake, bump(t, at, 0.05));
    } else { // bolt or slide
      const pull = bump(t, at, 0.07);
      p.dz += pull * (isPistol ? 0.02 : 0.05);
      p.yaw -= pull * 0.12;
      p.bolt = Math.max(p.bolt, pull);
      p.shake = Math.max(p.shake, bump(t, at + 0.04, 0.04));
    }
  }
  // magazine: drops away after `out`, new one rises and seats at `in`
  if (t > outAt && t < inAt) {
    const mid = (outAt + inAt) / 2;
    p.mag = t < mid ? smooth((t - outAt) / (mid - outAt) * 1.6) : 1 - smooth((t - mid) / (inAt - mid));
  }
  return p;
}

// ---------- main loop ----------
const timer = new THREE.Timer();
const toCam = new THREE.Vector3();
let lastFrame = 0;
function tick(ts) {
  // Battery saver: draw at most ~30 frames a second.
  const cap = perf().fps;
  if (cap < 60 && ts - lastFrame < 1000 / cap - 4) { requestAnimationFrame(tick); return; }
  lastFrame = ts;
  timer.update(ts);
  const dt = Math.min(timer.getDelta(), 0.05);
  const time = timer.getElapsed();
  updateAim(dt);

  if (state === 'play' && mode === 'tag') {
    tag.update(performance.now());
  } else if (state === 'play') {
    // spawning
    spawnT -= dt;
    const maxAlive = 3 + wave;
    if (spawnT <= 0 && enemies.length < maxAlive) {
      spawnEnemy();
      spawnT = Math.max(0.55, 2.3 - wave * 0.2) * (0.7 + Math.random() * 0.6) * diff().spawn;
    }
    // enemies fly at you
    for (const e of [...enemies]) {
      e.age += dt;
      const m = e.mesh;
      m.scale.setScalar(easeOutBack(Math.min(1, e.age * 2.2))); // warp in with a little overshoot
      toCam.copy(camera.position).sub(m.position);
      const dist = toCam.length();
      toCam.normalize();
      const sp = e.t.speed * (1 + wave * 0.06) * (slowT > 0 ? 0.35 : 1) * diff().speed;
      m.position.addScaledVector(toCam, sp * dt);
      const wig = (e.type === 'zip' ? 2.4 : 0.6) * (slowT > 0 ? 0.35 : 1);
      m.position.x += Math.cos(time * 2.3 + e.phase) * wig * dt;
      m.position.y += Math.sin(time * 3.1 + e.phase) * wig * 0.5 * dt;
      m.lookAt(camera.position);
      for (const r of m.userData.rotors) r.rotation.x += dt * (slowT > 0 ? 8 : 30);
      const blink = (time + e.phase) % 3.2 < 0.12; // drones blink now and then
      m.children[2].scale.y = (blink ? 0.04 : 0.22) * e.t.size * 0.55;
      // flash white when hit
      e.hitT -= dt;
      m.children[0].material = e.hitT > 0 ? mat(0xffffff, 0xffffff) : mat(e.t.body);
      if (dist < 1.6) {
        burst(m.position, e.t.body, 10, 3);
        removeEnemy(e);
        showHitFrom(m.position);
        hurt(Math.round((e.t.dmg || (e.type === 'brute' ? 30 : 15)) * diff().hurt));
        if (state !== 'play') break;
      }
    }
    if (comboT > 0) { comboT -= dt; if (comboT <= 0) $('combo').classList.remove('on'); }
    updatePickups(dt, time);
  } else {
    // idle drones circling behind the menu
    for (const e of enemies) e.mesh.rotation.y += dt;
  }

  // reload timer (both modes)
  if (state === 'play' && reloading > 0) {
    reloading -= dt;
    const prog = 1 - Math.max(0, reloading) / weapon.reload;
    $('reloadBar').style.width = (prog * 100) + '%';
    $('rarc').style.strokeDashoffset = String(RING * (1 - prog));
    if (reloading <= 0) {
      reloading = 0; ammo = weapon.mag;
      $('ammo').parentElement.classList.remove('reload');
      reloadDone();
      updateHud();
    }
  }

  updateDebris(dt);
  if (tracerT > 0) { tracerT -= dt; if (tracerT <= 0) tracer.visible = false; }

  // trigger: automatic guns keep firing while held
  fireCooldown = Math.max(0, fireCooldown - dt);
  if (switching > 0) switching = Math.max(0, switching - dt);
  if (state === 'play' && triggerHeld && weapon.auto && fireCooldown <= 0) fire();
  updateShells(dt);

  // gun: recoil, sway, bob, reload, weapon swap
  recoil = Math.max(0, recoil - dt * (weapon.auto ? 14 : 7));
  if (recoil < 0.6) flashMesh.visible = false;
  const rp = reloading > 0 ? 1 - reloading / weapon.reload : 0; // reload progress 0..1
  const rl = reloading > 0 ? reloadPose(weapon, rp) : REST_POSE;
  const swap = switching > 0 ? Math.sin((switching / 0.45) * Math.PI) : 0;
  const sway = THREE.MathUtils.clamp(aim.lastTurn * 0.03, -0.12, 0.12);
  const k = weapon.kick;
  gun.position.set(
    gunRest.x + sway * 0.3 + rl.dx,
    gunRest.y + rl.dy - swap * 0.25 + Math.sin(time * 2) * 0.002,
    gunRest.z + recoil * 0.04 * k + rl.dz
  );
  // kick up on each shot; on reload tilt the gun over to swap the magazine
  gun.rotation.set(gunPitch + recoil * 0.14 * k + rl.pitch, gunYaw - sway * 0.4 + rl.yaw, -sway * 0.5 - rl.roll);
  flashLight.intensity = flashMesh.visible ? 6 : 0;
  // moving parts on models that have them: magazine out and back in, charging handle
  const gm = gunModels.get(weapon.id);
  if (gm?.magazine) {
    gm.magazine.position.copy(gm.magRest);
    gm.magazine.position.y -= rl.mag * 0.6;
    gm.magazine.position.z += rl.mag * 0.12;
    gm.magazine.visible = rl.mag < 0.95;
  }
  if (gm?.handle) {
    gm.handle.position.copy(gm.handleRest);
    gm.handle.position.z += rl.bolt * 0.12;
  }
  // camera shake on the hard moments (mag seated, bolt home)
  const shake = rl.shake;
  gunCam.position.set((Math.random() - 0.5) * shake * 0.004, (Math.random() - 0.5) * shake * 0.004, 0);

  updateFeel(dt);
  if (!$('menu').hidden) updatePreview(dt, time);
  if (state === 'play' && mode === 'solo') updateArrows();
  else for (const a of arrowEls) a.style.display = 'none';

  renderer.clear();
  renderer.render(scene, camera);
  if (state === 'play') {
    renderer.clearDepth();
    renderer.render(gunScene, gunCam);
  }
  requestAnimationFrame(tick);
}

// Behind the menu, show the room (or camera, once allowed) with a couple of idle drones.
placeGun();
resize();

// ---------- loadout on the start screen ----------
// A slowly turning 3D view of the chosen gun with its stats.
const pvCanvas = $('preview');
const pvLoading = $('pvLoading');
const pvRenderer = new THREE.WebGLRenderer({ canvas: pvCanvas, antialias: true, alpha: true });
pvRenderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const pvScene = new THREE.Scene();
pvScene.environment = new THREE.PMREMGenerator(pvRenderer).fromScene(new RoomEnvironment(), 0.04).texture;
pvScene.environmentIntensity = 0.8;
pvScene.add(new THREE.HemisphereLight(0xffffff, 0x302a28, 1.2));
const pvKey = new THREE.DirectionalLight(0xffffff, 2.2);
pvKey.position.set(1, 2, 2);
pvScene.add(pvKey);
const pvRim = new THREE.DirectionalLight(0xff6a3d, 2.5);
pvRim.position.set(-2, 1, -2);
pvScene.add(pvRim);
const pvCam = new THREE.PerspectiveCamera(28, 2, 0.01, 20);
let pvModel = null, pvId = null, pvSpin = 0;
const STAT_DEFS = [
  ['Damage', (w) => w.body / 55, (w) => w.body],
  ['Headshot', (w) => w.head / 100, (w) => w.head],
  ['Fire rate', (w) => w.rpm / 650, (w) => w.rpm],
  ['Magazine', (w) => w.mag / 30, (w) => w.mag],
  ['Reload', (w) => 1.1 / w.reload, (w) => w.reload.toFixed(1) + 's'],
];
function renderLoadout() {
  $('gunName').textContent = weapon.name;
  $('gunKind').textContent = weapon.kind + (weapon.auto ? ' · automatic' : '');
  $('gunStats').innerHTML = STAT_DEFS.map(([label, f, v]) =>
    `<div class="stat-row"><span>${label}</span><div class="track"><i style="width:${Math.round(Math.min(1, f(weapon)) * 100)}%"></i></div><b>${v(weapon)}</b></div>`).join('');
}
function cycleWeapon(step) {
  initAudio();
  selectWeapon(WEAPONS[(WEAPONS.indexOf(weapon) + step + WEAPONS.length) % WEAPONS.length]);
  pvSpin = 1;
  renderLoadout();
  const head = $('gunName').parentElement;
  head.classList.remove('next', 'prev'); void head.offsetWidth; head.classList.add(step > 0 ? 'next' : 'prev');
}
function renderFinishes() {
  const lv = progress.info().level, cur = progress.finish();
  $('finishName').textContent = cur.name;
  $('finishes').innerHTML = FINISHES.map((f) => {
    const locked = f.level > lv;
    return `<button type="button" role="radio" data-f="${f.id}" aria-checked="${f.id === cur.id}" aria-label="${f.name}${locked ? `, unlocks at level ${f.level}` : ''}"${locked ? ' class="locked"' : ''} style="background:${f.swatch}">${locked ? `<small>${f.level}</small>` : ''}</button>`;
  }).join('');
}
$('finishes').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const f = FINISHES.find((x) => x.id === b.dataset.f);
  if (f.level > progress.info().level) { $('finishName').textContent = `${f.name} · unlocks at level ${f.level}`; return; }
  progress.setFinish(f.id);
  for (const gm of gunModels.values()) if (gm) applyFinish(gm.root, f);
  pvSpin = 1;
  renderFinishes();
});
function renderLevel() {
  const { level, into, need } = progress.info();
  $('lvlNum').textContent = level;
  $('lvlBar').style.width = (into / need * 100) + '%';
  $('lvlXp').textContent = `${into} / ${need} XP`;
  renderFinishes();
}
/** Awards XP and returns the little summary shown on end screens. */
function awardXp(amount) {
  const r = progress.add(amount);
  renderLevel();
  const up = r.after.level > r.before.level;
  if (up) setTimeout(() => confetti(160), 400);
  const pct = (r.after.into / r.after.need) * 100;
  return `<div class="xpgain${up ? ' up' : ''}"><div class="xprow"><b>+${r.gained} XP</b><span>Level ${r.after.level}</span></div>`
    + `<div class="bar"><i style="width:${pct}%"></i></div>`
    + (up ? `<p>Level up!${r.unlocked.length ? ` New finish: ${r.unlocked.map((f) => f.name).join(', ')}` : ''}</p>` : '')
    + '</div>';
}
// ---------- daily challenges ----------
function challenge(id, n = 1) {
  for (const c of daily.bump(id, n)) {
    progress.add(REWARD);
    renderLevel();
    setTimeout(() => { callout('Challenge complete', `${c.text} · +${REWARD} XP`); confetti(70); }, 900);
  }
  renderDailyBadge();
}
function renderDailyBadge() { $('dailyBadge').textContent = `${daily.doneCount()}/3`; }
function renderDaily() {
  $('dailyList').innerHTML = daily.list().map((c) =>
    `<li class="${c.done ? 'done' : ''}"><div><b>${c.text}</b><span>${c.done ? 'Done' : `${c.count} / ${c.target}`} · +${REWARD} XP${c.tag ? ' · laser tag' : ''}</span></div>`
    + `<div class="bar"><i style="width:${(c.count / c.target) * 100}%"></i></div></li>`).join('');
  $('dailyReset').textContent = `New challenges in ${daily.resetsIn()}.`;
}
$('dailyBtn').addEventListener('click', () => { renderDaily(); $('menu').hidden = true; $('daily').hidden = false; });
$('dailyBack').addEventListener('click', () => { $('daily').hidden = true; $('menu').hidden = false; });

/** Adds to the lifetime stats and celebrates any badge that unlocks. */
function recordCareer(delta) {
  const fresh = addAndCheck(delta);
  if (!fresh.length) return;
  toast(`Badge unlocked: ${fresh.map((a) => a.label).join(', ')}`);
  sfx.wave?.();
}

function renderProfile() {
  const c = career.get();
  const info = progress.info();
  const tile = ([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`;
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0) + '%';
  $('profileLead').textContent = `Level ${info.level} · ${progress.xp()} XP in total`;
  $('profileTag').innerHTML = [[c.tagRounds, 'Rounds'], [c.tagWins, 'Wins'], [c.tagTags, 'Tagged'], [pct(c.tagWins, c.tagRounds), 'Win rate']].map(tile).join('');
  $('profileSolo').innerHTML = [[c.soloGames, 'Games'], [best, 'Best score'], [c.bestWave, 'Best wave'], [c.soloKills, 'Drones shot'],
    [pct(c.hits, c.shots), 'Accuracy'], [c.heads, 'Headshots']].map(tile).join('');
  const got = ACHIEVEMENTS.filter((a) => a.done(c)).length;
  $('badgeCount').textContent = `${got} of ${ACHIEVEMENTS.length}`;
  $('profileBadges').innerHTML = ACHIEVEMENTS.map((a) => {
    const on = a.done(c);
    return `<li class="${on ? 'on' : ''}"><b>${on ? '★' : '☆'} ${a.label}</b><span>${a.hint}</span></li>`;
  }).join('');
}
$('profileBtn').addEventListener('click', () => { renderProfile(); $('menu').hidden = true; $('profile').hidden = false; });
$('profileBack').addEventListener('click', () => { $('profile').hidden = true; $('menu').hidden = false; });
renderDailyBadge();

$('prevGun').addEventListener('click', () => cycleWeapon(-1));
$('nextGun').addEventListener('click', () => cycleWeapon(1));
function updatePreview(dt, time) {
  const w = pvCanvas.clientWidth, h = pvCanvas.clientHeight;
  if (!w || !h) return;
  if (pvCanvas.width !== Math.round(w * pvRenderer.getPixelRatio())) {
    pvRenderer.setSize(w, h, false);
    pvCam.aspect = w / h;
    pvCam.updateProjectionMatrix();
    pvId = null;
  }
  const gm = gunModels.get(weapon.id);
  const loading = !gm && !gunFailed.has(weapon.id);
  if (pvLoading.hidden === loading) pvLoading.hidden = !loading;
  if (gm && pvId !== weapon.id) {
    if (pvModel) pvScene.remove(pvModel);
    pvModel = gm.root.clone(true);
    pvModel.traverse((o) => { if (o.name === weapon.magNode) { o.visible = true; } });
    pvScene.add(pvModel);
    pvId = weapon.id;
    // fit the whole gun in view, side on
    const len = weapon.length;
    const dist = (len * 0.62) / Math.tan((pvCam.fov * D2R) / 2) / Math.min(pvCam.aspect, 2.4) * 0.8;
    pvCam.position.set(0, len * 0.08, dist);
    pvCam.lookAt(0, 0, 0);
  }
  if (!pvModel) return;
  pvSpin = Math.max(0, pvSpin - dt * 1.5);
  pvModel.rotation.y = -Math.PI / 2 + Math.sin(time * 0.6) * 0.32 + pvSpin * pvSpin * Math.PI * 2;
  pvModel.rotation.z = Math.sin(time * 0.9) * 0.03;
  pvRenderer.render(pvScene, pvCam);
}
renderLoadout();
renderLevel();

// ---------- installable web app ----------
// On the web (not inside the iOS/Android app), cache the game for fast repeat visits
// and offer an "Install app" button where the browser supports it.
if ('serviceWorker' in navigator && !window.Capacitor?.isNativePlatform?.() && window.isSecureContext && !import.meta.env?.DEV) {
  addEventListener('load', () => {
    const swPath = '../sw.js'; // a variable, so the bundler leaves it alone: sw.js sits next to index.html in both layouts
    navigator.serviceWorker.register(new URL(swPath, import.meta.url), { scope: './' })
      .catch((e) => console.warn('Offline cache not available:', e));
  });
}
let installPrompt = null;
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  $('installBtn').hidden = false;
});
$('installBtn').addEventListener('click', async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  const { outcome } = await installPrompt.userChoice.catch(() => ({}));
  if (outcome === 'accepted') $('installBtn').hidden = true;
  installPrompt = null;
});
addEventListener('appinstalled', () => { $('installBtn').hidden = true; toast('Installed. Open it from your home screen.'); });

// ---------- settings ----------
const APP_VERSION = '1.0.0'; // keep in step with package.json and the app store versions
$('appVersion').textContent = APP_VERSION;
if (!isNative()) $('orientNote').textContent = 'The game plays best sideways. Follow my phone uses whichever way you hold it.';
function renderOrientation() {
  const cur = getOrientation();
  $('orientChoices').innerHTML = CHOICES().map((c) =>
    `<button type="button" role="radio" data-o="${c.id}" aria-checked="${c.id === cur}">${c.label}</button>`).join('');
}
$('orientChoices').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  await setOrientation(b.dataset.o);
  renderOrientation();
});
function renderSettings() {
  $('volume').value = settings.get('volume');
  $('vibrate').checked = settings.get('vibrate');
  $('lefty').checked = settings.get('lefty');
  $('sens').value = settings.get('sens');
  $('diffChoices').innerHTML = Object.entries(DIFFS).map(([id, d]) =>
    `<button type="button" role="radio" data-d="${id}" aria-checked="${id === settings.get('diff')}">${d.label}</button>`).join('');
  $('perfChoices').innerHTML = Object.entries(PERF).map(([id, p]) =>
    `<button type="button" role="radio" data-p="${id}" aria-checked="${id === settings.get('perf')}">${p.label}</button>`).join('');
  $('sensVal').textContent = settings.get('sens').toFixed(1) + 'x';
  const cur = settings.get('cross');
  $('crossChoices').innerHTML = Object.entries(CROSS_COLOURS).map(([id, c]) =>
    `<button type="button" role="radio" aria-label="${id}" data-c="${id}" aria-checked="${id === cur}" style="background:${c}"></button>`).join('');
}
$('volume').addEventListener('input', (e) => settings.set('volume', +e.target.value));
$('volume').addEventListener('change', () => { initAudio(); sample('hitmarker', { vol: 0.8 }); });
$('sens').addEventListener('input', (e) => { settings.set('sens', +e.target.value); $('sensVal').textContent = (+e.target.value).toFixed(1) + 'x'; });
$('vibrate').addEventListener('change', (e) => { settings.set('vibrate', e.target.checked); buzz(30); });
$('lefty').addEventListener('change', (e) => { settings.set('lefty', e.target.checked); placeGun(); });
$('diffChoices').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) { settings.set('diff', b.dataset.d); renderSettings(); }
});
$('perfChoices').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) { settings.set('perf', b.dataset.p); renderSettings(); }
});
$('crossChoices').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) { settings.set('cross', b.dataset.c); renderSettings(); }
});
let settingsFrom = 'menu';
function openSettings(from) {
  settingsFrom = from;
  renderOrientation(); renderSettings();
  $(from).hidden = true;
  $('settings').hidden = false;
}
$('settingsBtn').addEventListener('click', () => openSettings('menu'));
$('settingsBack').addEventListener('click', () => { $('settings').hidden = true; $(settingsFrom).hidden = false; });
$('howBtn').addEventListener('click', () => { $('menu').hidden = true; $('howto').hidden = false; });
$('howBack').addEventListener('click', () => { $('howto').hidden = true; $('menu').hidden = false; });
setOrientation(getOrientation());
document.addEventListener('orientationpref', renderOrientation);
$('weaponBtn').innerHTML = `<b>${weapon.name}</b><span>${weapon.kind}</span>`;
updateHud();
if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) { buildRoom(); booted = true; }
else {
  // Draw something pleasant behind the start card until the camera is allowed.
  renderer.setClearColor(0x1a1f2b, 1);
}
for (let i = 0; i < 2; i++) {
  spawnEnemy();
  enemies[i].mesh.scale.setScalar(1);
  enemies[i].mesh.position.set(i ? 2.2 : -2.4, i ? 0.6 : -0.3, -6.5);
}
requestAnimationFrame(tick);

// ---------- Android back button (native app) ----------
// Without this, Back closes the app straight away, even mid-match.
function androidBack(exitApp) {
  const open = (id) => !$(id).hidden;
  if (open('tips')) { closeTips(); return; }
  if (state === 'play' && mode === 'solo') { pauseGame(); return; }
  if (state === 'play' && mode === 'tag') { toast('Tap Leave to quit the room'); return; }
  const back = [['pause', 'resume'], ['settings', 'settingsBack'], ['howto', 'howBack'], ['daily', 'dailyBack'],
    ['profile', 'profileBack'], ['tagSetup', 'tagBack'], ['over', 'overMenu']];
  for (const [panel, btn] of back) if (open(panel)) { $(btn).click(); return; }
  if (open('lobby') || open('tagEnd')) { toast('Tap Leave room to quit the room'); return; }
  exitApp();
}
if (isNative()) {
  import('@capacitor/app')
    .then(({ App }) => App.addListener('backButton', () => androidBack(() => App.exitApp())))
    .catch((e) => console.warn('Back button handler unavailable:', e));
}

// ---------- laser tag hookup ----------
const tag = initTag({
  video,
  async startCamera() {
    initAudio();
    const ok = await startCamera();
    if (ok) hasCamera = true;
    return ok;
  },
  enterPlay() {
    setMode('tag');
    for (const e of [...enemies]) removeEnemy(e);
    if (room) room.visible = false;
    scene.fog = null;
    renderer.setClearColor(0x000000, 0);
    camera.quaternion.identity();
    ammo = weapon.mag; reloading = 0; sfx.stopReload(); cancelReloadUi();
    $('ammo').parentElement.classList.remove('reload');
    $('hud').hidden = false;
    state = 'play';
    keepAwake(true);
    updateHud();
    showTips('tag');
  },
  pausePlay() {
    state = 'paused';
    $('hud').hidden = true;
  },
  exitToMenu() {
    state = 'menu';
    keepAwake(false);
    triggerHeld = false;
    setScope(false);
    setLowHealth(0);
    closeTips();
    $('hud').hidden = true;
    setMode('solo');
    if (room) { room.visible = true; scene.fog = new THREE.Fog(0xe9e4da, 18, 40); renderer.setClearColor(0xe9e4da, 1); }
  },
  sfx, buzz, toast,
  flash() {
    const f = $('flash');
    f.classList.add('hit');
    setTimeout(() => f.classList.remove('hit'), 60);
  },
  resetStats,
  statsHtml,
  shareText,
  recordRound(won, kills) {
    recordCareer({ tagRounds: 1, tagWins: won ? 1 : 0, tagTags: kills, shots: stats.shots, hits: stats.hits, heads: stats.heads });
  },
  callout,
  feedLine,
  hitmark(dmg = 0, head = false, out = false) {
    feedback.hit(out ? 'kill' : head ? 'head' : 'hit', dmg);
    if (head) challenge('heads');
    if (out) {
      challenge('tagkills');
      fxPop('TAGGED!', innerWidth / 2, innerHeight / 2 - 40, 'score big');
      fxRing(innerWidth / 2, innerHeight / 2, '#ff4d2e', 2);
      fxShake(1.2);
    }
  },
  challenge,
  /** Big animated countdown number in the middle of the screen. */
  count(text, go = false) {
    const c = $('count');
    c.textContent = text;
    c.className = '';
    void c.offsetWidth;
    c.className = go ? 'on go' : 'on';
    tone(go ? 880 : 520, go ? 1320 : 520, 0.12, 'square', 0.06);
    buzz(go ? [30, 40, 30] : 15);
    if (go) fxRing(innerWidth / 2, innerHeight / 2, '#3ee08f', 3);
  },
  setLowHealth,
  awardXp,
});
