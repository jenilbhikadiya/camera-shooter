// Player settings kept on this phone: sound, vibration, handedness, crosshair colour.

const KEY = 'camshooter.settings';
const DEFAULTS = { volume: 0.8, vibrate: true, lefty: false, cross: 'white', sens: 1, perf: 'balanced', diff: 'normal' };
// Solo difficulty: drone speed, damage to you, spawn rate and XP multiplier.
export const DIFFS = {
  easy: { label: 'Easy', speed: 0.75, hurt: 0.6, spawn: 1.3, xp: 0.75 },
  normal: { label: 'Normal', speed: 1, hurt: 1, spawn: 1, xp: 1 },
  hard: { label: 'Hard', speed: 1.3, hurt: 1.4, spawn: 0.75, xp: 1.5 },
};
export const diff = () => DIFFS[values.diff] || DIFFS.normal;
// Graphics presets: render resolution, body-tracking interval (ms) and frame rate cap.
export const PERF = {
  high: { label: 'High', ratio: 2, detect: 60, fps: 60 },
  balanced: { label: 'Balanced', ratio: 1.5, detect: 80, fps: 60 },
  saver: { label: 'Battery saver', ratio: 1, detect: 130, fps: 30 },
};
export const perf = () => PERF[values.perf] || PERF.balanced;
export const CROSS_COLOURS = { white: '#ffffff', green: '#3ee08f', yellow: '#ffd23f', cyan: '#3fd8ff', pink: '#ff5fa2' };

let values = { ...DEFAULTS };
try { values = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { /* storage blocked */ }
const listeners = new Set();

export const settings = {
  get: (k) => values[k],
  set(k, v) {
    values[k] = v;
    try { localStorage.setItem(KEY, JSON.stringify(values)); } catch { /* storage blocked */ }
    apply();
    for (const f of listeners) f(k, v);
  },
  onChange: (f) => listeners.add(f),
};

function apply() {
  document.body.classList.toggle('lefty', !!values.lefty);
  document.documentElement.style.setProperty('--cross', CROSS_COLOURS[values.cross] || '#fff');
}
apply();
