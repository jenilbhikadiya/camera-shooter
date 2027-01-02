// Lifetime stats shown on the "Your stats" screen. Kept only on this phone.
const KEY = 'camshooter.career';
const ZERO = { soloGames: 0, soloKills: 0, bestWave: 0, tagRounds: 0, tagWins: 0, tagTags: 0, shots: 0, hits: 0, heads: 0 };
const MAX = ['bestWave']; // kept as the highest value, not added up

function load() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { /* storage blocked or bad data */ }
  const c = { ...ZERO };
  for (const k of Object.keys(ZERO)) if (Number.isFinite(saved[k]) && saved[k] >= 0) c[k] = saved[k];
  return c;
}

export const career = {
  get: load,
  add(delta) {
    const c = load();
    for (const [k, v] of Object.entries(delta)) {
      if (!(k in ZERO) || !Number.isFinite(v) || v < 0) continue;
      c[k] = MAX.includes(k) ? Math.max(c[k], v) : c[k] + v;
    }
    try { localStorage.setItem(KEY, JSON.stringify(c)); } catch { /* storage blocked */ }
    return c;
  },
};
