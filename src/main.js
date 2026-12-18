import * as THREE from 'three';
import { initTag } from './tag.js';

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
const MAG = 12;
const RELOAD_TIME = 1.3; // seconds

// ---------- renderer & scenes ----------
const canvas = $('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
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

// ---------- the gun ----------
const gun = new THREE.Group();
let magazine = null;
{
  const body = 0x2b2f3a, dark = 0x16181f, metal = 0x8a93a6, orange = 0xff6a2b;
  block(gun, body, 0.16, 0.16, 0.62, 0, 0, 0);            // receiver
  block(gun, dark, 0.09, 0.09, 0.42, 0, 0.03, -0.5);      // barrel
  block(gun, metal, 0.12, 0.12, 0.08, 0, 0.03, -0.72);    // muzzle
  block(gun, orange, 0.17, 0.05, 0.4, 0, 0.1, -0.05);     // top stripe
  block(gun, dark, 0.05, 0.07, 0.08, 0, 0.15, 0.12);      // rear sight
  block(gun, dark, 0.04, 0.07, 0.05, 0, 0.13, -0.3);      // front sight
  block(gun, body, 0.12, 0.26, 0.12, 0, -0.18, 0.18).rotation.x = 0.25; // grip
magazine = block(gun, orange, 0.1, 0.22, 0.12, 0, -0.17, -0.12); // magazine (drops out on reload)
  block(gun, body, 0.14, 0.14, 0.24, 0, -0.02, 0.38);     // stock
}
const flashMesh = new THREE.Mesh(
  new THREE.OctahedronGeometry(0.11, 0),
  new THREE.MeshBasicMaterial({ color: 0xffd25a, transparent: true, opacity: 0.95 })
);
flashMesh.position.set(0, 0.03, -0.82);
flashMesh.visible = false;
gun.add(flashMesh);
gun.scale.setScalar(0.55);
gunScene.add(gun);
const gunRest = new THREE.Vector3();
function placeGun() {
  const portrait = innerWidth < innerHeight;
  gunRest.set(portrait ? 0.1 : 0.2, portrait ? -0.3 : -0.24, -0.85);
  gun.rotation.set(0, portrait ? 0.04 : 0.1, 0);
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

// ---------- audio (synthesised, no files) ----------
let actx = null;
let noiseBuf = null;
function initAudio() {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
    if (!noiseBuf) {
      noiseBuf = actx.createBuffer(1, actx.sampleRate * 0.6, actx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
  } catch { actx = null; }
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
  src.connect(filt).connect(g).connect(actx.destination);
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
  o.connect(g).connect(actx.destination);
  o.start(t); o.stop(t + dur);
}
const sfx = {
  shot() { noise(0.12, 1800, 'bandpass', 0.6); tone(420, 90, 0.1, 'square', 0.12); },
  hit() { tone(900, 1300, 0.06, 'square', 0.08); },
  boom() { noise(0.45, 500, 'lowpass', 0.9); tone(120, 40, 0.35, 'sine', 0.4); },
  hurt() { tone(160, 60, 0.3, 'sawtooth', 0.25); noise(0.2, 300, 'lowpass', 0.5); },
  empty() { tone(1400, 1200, 0.03, 'square', 0.06); },
  reload() { // mag out, mag in, slide
    tone(500, 300, 0.05, 'square', 0.08); noise(0.05, 2500, 'highpass', 0.25);
    setTimeout(() => { tone(700, 900, 0.05, 'square', 0.09); noise(0.05, 3000, 'highpass', 0.3); }, RELOAD_TIME * 600);
    setTimeout(() => { noise(0.09, 1800, 'bandpass', 0.45); tone(900, 1400, 0.05, 'square', 0.06); }, RELOAD_TIME * 880);
  },
  wave() { tone(440, 880, 0.25, 'triangle', 0.15); },
};
const buzz = (ms) => { try { navigator.vibrate?.(ms); } catch { /* not supported */ } };

// ---------- camera feed ----------
const video = $('cam');
let hasCamera = false;
async function startCamera() {
  if (video.srcObject) return true;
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
  if (mode === 'tag') { fire(); return; } // in laser tag you aim by pointing the phone
  if (locked) { fire(); return; }
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false };
  if (aim.sensors) fire(); // with motion aim, a touch is always a shot
});
addEventListener('pointermove', (e) => {
  if (state !== 'play' || mode === 'tag') return;
  if (locked) {
    aim.yaw -= e.movementX * 0.0025;
    aim.pitch -= e.movementY * 0.0025;
    return;
  }
  if (!drag || drag.id !== e.pointerId) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  drag.x = e.clientX; drag.y = e.clientY;
  if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 8) drag.moved = true;
  const k = (camera.fov * D2R) / innerHeight;
  if (aim.sensors) {
    aim.yawOffset += dx * k; // drag to turn on top of motion aim
  } else {
    aim.yaw += dx * k;
    aim.pitch += dy * k;
  }
});
addEventListener('pointerup', (e) => {
  if (!drag || drag.id !== e.pointerId) return;
  if (!drag.moved && !aim.sensors && state === 'play') fire();
  drag = null;
});
addEventListener('pointercancel', () => { drag = null; });
document.addEventListener('pointerlockchange', () => { locked = document.pointerLockElement === canvas; });

$('fire').addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); fire(); });
$('reloadBtn').addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); initAudio(); reload(); });
$('recal').addEventListener('click', (e) => { e.stopPropagation(); recenter(); toast('Recentered'); });
addEventListener('keydown', (e) => {
  if (state !== 'play') return;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (k === ' ') { e.preventDefault(); fire(); return; }
  if (k === 'r') { reload(); return; }
  if (k === 'c') { recenter(); return; }
  keys.add(k);
});
addEventListener('keyup', (e) => keys.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key));
addEventListener('blur', () => keys.clear());

// ---------- enemies ----------
const TYPES = {
  drone: { hp: 1, speed: 1.15, size: 1, score: 100, body: 0x2bb3a3, trim: 0xf4f1e8, eye: 0xff3b2f },
  zip:   { hp: 1, speed: 2.1,  size: 0.75, score: 150, body: 0xffc83d, trim: 0x2b2f3a, eye: 0x2b8cff },
  brute: { hp: 4, speed: 0.6,  size: 1.6, score: 300, body: 0xd8433a, trim: 0x2b2f3a, eye: 0xffe14d },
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
  return g;
}

const enemies = [];
const enemyRoots = [];
function spawnEnemy() {
  let type = 'drone';
  const r = Math.random();
  if (wave >= 2 && r < 0.12 + wave * 0.02) type = 'brute';
  else if (wave >= 3 && r > 0.72) type = 'zip';
  const t = TYPES[type];
  const mesh = makeEnemyMesh(t);
  // Spawn somewhere you have to turn to find, wider each wave.
  const spread = Math.min(Math.PI, 0.9 + wave * 0.35);
  const camYaw = Math.atan2(-tmpV.set(0, 0, -1).applyQuaternion(camera.quaternion).x, -tmpV.z);
  const yaw = camYaw + (Math.random() * 2 - 1) * spread;
  const pitch = (Math.random() * 0.5 - 0.12);
  const dist = 11 + Math.random() * 4;
  mesh.position.set(-Math.sin(yaw) * Math.cos(pitch) * dist, Math.sin(pitch) * dist, -Math.cos(yaw) * Math.cos(pitch) * dist);
  mesh.scale.setScalar(0.01);
  scene.add(mesh);
  const e = { mesh, type, t, hp: t.hp, age: 0, phase: Math.random() * 6.28, hitT: 0 };
  mesh.userData.enemy = e;
  enemies.push(e);
  enemyRoots.push(mesh);
}
function removeEnemy(e) {
  scene.remove(e.mesh);
  const i = enemies.indexOf(e);
  if (i >= 0) { enemies.splice(i, 1); enemyRoots.splice(i, 1); }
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
let score = 0, wave = 1, hp = 100, ammo = MAG, reloading = 0, kills = 0, killsNeeded = 0;
let spawnT = 0, combo = 0, comboT = 0, recoil = 0, best = 0;
try { best = +localStorage.getItem('camshooter.best') || 0; } catch { /* storage blocked */ }
$('best').textContent = best;

const ray = new THREE.Raycaster();
const center = new THREE.Vector2(0, 0);

function fire() {
  if (state !== 'play') return;
  initAudio();
  if (reloading > 0) return;
  if (ammo <= 0) { sfx.empty(); reload(); return; }
  ammo--;
  recoil = 1;
  sfx.shot();
  buzz(12);
  flashMesh.visible = true;
  flashMesh.rotation.z = Math.random() * 3;
  const cross = $('cross');
  cross.classList.remove('kick'); void cross.offsetWidth; cross.classList.add('kick');
  setTimeout(() => cross.classList.remove('kick'), 90);

  if (mode === 'tag') {
    tag.shoot();
    if (ammo === 0) setTimeout(reload, 250);
    updateHud();
    return;
  }

  camera.updateMatrixWorld();
  ray.setFromCamera(center, camera);
  const hits = ray.intersectObjects(enemyRoots, true);
  const start = new THREE.Vector3(0.18, -0.22, -0.4).applyMatrix4(camera.matrixWorld);
  let end;
  if (hits.length) {
    end = hits[0].point;
    let o = hits[0].object;
    while (o && !o.userData.enemy) o = o.parent;
    if (o) damage(o.userData.enemy, end);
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

function damage(e, point) {
  e.hp--;
  e.hitT = 0.12;
  sfx.hit();
  burst(point, e.t.body, 3, 2);
  const cross = $('cross');
  cross.classList.add('hitmark');
  setTimeout(() => cross.classList.remove('hitmark'), 120);
  if (e.hp <= 0) {
    combo = comboT > 0 ? combo + 1 : 1;
    comboT = 2.2;
    const mult = Math.min(combo, 5);
    score += e.t.score * mult;
    kills++;
    sfx.boom();
    buzz(30);
    burst(e.mesh.position, e.t.body, 18 * e.t.size, 5);
    burst(e.mesh.position, e.t.trim, 8 * e.t.size, 4);
    removeEnemy(e);
    const c = $('combo');
    c.textContent = mult > 1 ? `Combo x${mult}` : '';
    c.classList.toggle('on', mult > 1);
    if (kills >= killsNeeded) nextWave();
  }
  updateHud();
}

function reload() {
  if (reloading > 0 || ammo === MAG || state !== 'play') return;
  reloading = RELOAD_TIME;
  sfx.reload();
  $('ammo').parentElement.classList.add('reload');
  updateHud();
}

function hurt(amount) {
  hp = Math.max(0, hp - amount);
  sfx.hurt();
  buzz([60, 40, 60]);
  const f = $('flash');
  f.classList.add('hit');
  setTimeout(() => f.classList.remove('hit'), 60);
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
  sfx.wave();
  toast(`Wave ${wave}`);
  updateHud();
}

function updateHud() {
  $('score').textContent = score;
  $('wave').textContent = wave;
  $('ammo').textContent = reloading > 0 ? 'Reloading' : ammo;
  $('ammo').parentElement.classList.toggle('low', reloading <= 0 && ammo <= 3);
  $('reloadBtn').classList.toggle('nudge', reloading <= 0 && ammo <= 3);
  if (reloading <= 0) $('reloadBar').style.width = (ammo / MAG * 100) + '%';
  if (mode === 'tag') return; // laser tag draws its own health
  const bar = $('hp');
  bar.style.width = hp + '%';
  bar.classList.toggle('low', hp <= 35);
}

function resetGame() {
  for (const e of [...enemies]) removeEnemy(e);
  score = 0; wave = 1; hp = 100; ammo = MAG; reloading = 0; kills = 0; killsNeeded = 8;
  spawnT = 1.2; combo = 0; comboT = 0;
  updateHud();
}

function gameOver() {
  state = 'over';
  if (document.pointerLockElement) document.exitPointerLock?.();
  if (score > best) {
    best = score;
    try { localStorage.setItem('camshooter.best', best); } catch { /* storage blocked */ }
  }
  $('best').textContent = best;
  $('final').textContent = score;
  $('finalWave').textContent = wave;
  $('hud').hidden = true;
  $('over').hidden = false;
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
  if (isMouse && !aim.sensors) {
    try { await canvas.requestPointerLock?.(); } catch { /* not allowed here: drag to aim instead */ }
  }
  resetGame();
  recenter();
  $('menu').hidden = true;
  $('over').hidden = true;
  $('hud').hidden = false;
  state = 'play';
  btn.disabled = false;
  toast(hasCamera ? 'Wave 1' : 'Practice room · Wave 1');
  setTimeout(() => {
    if (state === 'play' && !aim.sensors) toast(isMouse ? 'Move mouse or drag to aim' : 'Drag to aim, tap to shoot');
  }, 1500);
}
$('start').addEventListener('click', begin);
$('again').addEventListener('click', begin);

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

// ---------- main loop ----------
const timer = new THREE.Timer();
const toCam = new THREE.Vector3();
function tick(ts) {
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
      spawnT = Math.max(0.55, 2.3 - wave * 0.2) * (0.7 + Math.random() * 0.6);
    }
    // enemies fly at you
    for (const e of [...enemies]) {
      e.age += dt;
      const m = e.mesh;
      m.scale.setScalar(Math.min(1, e.age * 2.5));
      toCam.copy(camera.position).sub(m.position);
      const dist = toCam.length();
      toCam.normalize();
      const sp = e.t.speed * (1 + wave * 0.06);
      m.position.addScaledVector(toCam, sp * dt);
      const wig = e.type === 'zip' ? 2.4 : 0.6;
      m.position.x += Math.cos(time * 2.3 + e.phase) * wig * dt;
      m.position.y += Math.sin(time * 3.1 + e.phase) * wig * 0.5 * dt;
      m.lookAt(camera.position);
      for (const r of m.userData.rotors) r.rotation.x += dt * 30;
      // flash white when hit
      e.hitT -= dt;
      m.children[0].material = e.hitT > 0 ? mat(0xffffff, 0xffffff) : mat(e.t.body);
      if (dist < 1.6) {
        burst(m.position, e.t.body, 10, 3);
        removeEnemy(e);
        hurt(e.type === 'brute' ? 30 : 15);
        if (state !== 'play') break;
      }
    }
    if (comboT > 0) { comboT -= dt; if (comboT <= 0) $('combo').classList.remove('on'); }
  } else {
    // idle drones circling behind the menu
    for (const e of enemies) e.mesh.rotation.y += dt;
  }

  // reload timer (both modes)
  if (state === 'play' && reloading > 0) {
    reloading -= dt;
    $('reloadBar').style.width = ((1 - Math.max(0, reloading) / RELOAD_TIME) * 100) + '%';
    if (reloading <= 0) {
      reloading = 0; ammo = MAG;
      $('ammo').parentElement.classList.remove('reload');
      updateHud();
    }
  }

  updateDebris(dt);
  if (tracerT > 0) { tracerT -= dt; if (tracerT <= 0) tracer.visible = false; }

  // gun: recoil, sway, bob, reload dip
  recoil = Math.max(0, recoil - dt * 9);
  if (recoil < 0.6) flashMesh.visible = false;
  const rp = reloading > 0 ? 1 - reloading / RELOAD_TIME : 0; // reload progress 0..1
  const reloadDip = reloading > 0 ? Math.sin(rp * Math.PI) : 0;
  // magazine drops out in the first half of the reload and slides back in
  const magOut = reloading > 0 ? Math.max(0, Math.sin(Math.min(rp / 0.7, 1) * Math.PI)) : 0;
  magazine.position.y = -0.17 - magOut * 0.5;
  magazine.visible = magOut < 0.95;
  const sway = THREE.MathUtils.clamp(aim.lastTurn * 0.03, -0.12, 0.12);
  gun.position.set(
    gunRest.x + sway,
    gunRest.y - reloadDip * 0.25 + Math.sin(time * 2) * 0.008,
    gunRest.z + recoil * 0.07
  );
  gun.rotation.x = recoil * 0.25 - reloadDip * 0.6;
  gun.rotation.z = -sway * 1.2 + reloadDip * 0.4;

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
    ammo = MAG; reloading = 0;
    $('ammo').parentElement.classList.remove('reload');
    $('hud').hidden = false;
    state = 'play';
    updateHud();
  },
  pausePlay() {
    state = 'paused';
    $('hud').hidden = true;
  },
  exitToMenu() {
    state = 'menu';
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
  hitmark() {
    const c = $('cross');
    c.classList.add('hitmark');
    setTimeout(() => c.classList.remove('hitmark'), 150);
  },
});
