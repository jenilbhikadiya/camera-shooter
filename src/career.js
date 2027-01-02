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

// Badges on the "Your stats" screen, worked out from the lifetime stats above.
export const ACHIEVEMENTS = [
  { id: 'tag1', label: 'First tag', hint: 'Tag a player in laser tag', done: (c) => c.tagTags >= 1 },
  { id: 'win1', label: 'First win', hint: 'Win a laser tag round', done: (c) => c.tagWins >= 1 },
  { id: 'tag25', label: 'Sharpshooter', hint: 'Tag 25 players', done: (c) => c.tagTags >= 25 },
  { id: 'win10', label: 'Champion', hint: 'Win 10 laser tag rounds', done: (c) => c.tagWins >= 10 },
  { id: 'rounds25', label: 'Regular', hint: 'Play 25 laser tag rounds', done: (c) => c.tagRounds >= 25 },
  { id: 'wave5', label: 'Boss fighter', hint: 'Reach wave 5 in solo', done: (c) => c.bestWave >= 5 },
  { id: 'wave10', label: 'Survivor', hint: 'Reach wave 10 in solo', done: (c) => c.bestWave >= 10 },
  { id: 'drones100', label: 'Drone hunter', hint: 'Shoot 100 drones', done: (c) => c.soloKills >= 100 },
  { id: 'heads50', label: 'Headhunter', hint: 'Land 50 headshots', done: (c) => c.heads >= 50 },
];

/** Adds to the stats and returns the badges this just unlocked. */
export function addAndCheck(delta) {
  const before = career.get();
  const after = career.add(delta);
  return ACHIEVEMENTS.filter((a) => !a.done(before) && a.done(after));
}
