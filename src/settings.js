// Player settings kept on this phone: sound, vibration, handedness, crosshair colour.

const KEY = 'camshooter.settings';
const DEFAULTS = { volume: 0.8, vibrate: true, lefty: false, cross: 'white', sens: 1 };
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
