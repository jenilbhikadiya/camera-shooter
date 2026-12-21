// Daily challenges: three goals a day, the same for everyone on a given date,
// each worth bonus XP. Progress is kept on this phone and resets at local midnight.

export const REWARD = 150;
const KEY = 'camshooter.daily';

const POOL = [
  { id: 'kills', text: 'Down 25 drones', target: 25 },
  { id: 'heads', text: 'Land 10 headshots', target: 10 },
  { id: 'wave', text: 'Reach wave 4 in solo', target: 4, max: true },
  { id: 'pickups', text: 'Collect 3 crates', target: 3 },
  { id: 'brutes', text: 'Down 3 brutes', target: 3 },
  { id: 'awm', text: 'Down 5 drones with the AWM', target: 5 },
  { id: 'p226', text: 'Down 8 drones with the P226', target: 8 },
  { id: 'ak74', text: 'Down 15 drones with the AK-74', target: 15 },
  { id: 'tagplay', text: 'Play 2 laser tag rounds', target: 2, tag: true },
  { id: 'tagkills', text: 'Tag 3 players', target: 3, tag: true },
];

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
};
function seeded(str) { // small deterministic RNG from the date
  let h = 2166136261;
  for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; };
}
function pick(date) {
  const rnd = seeded(date);
  const pool = [...POOL];
  const out = [];
  let tag = 0;
  while (out.length < 3 && pool.length) {
    const c = pool.splice(Math.floor(rnd() * pool.length), 1)[0];
    if (c.tag && tag++) continue; // at most one that needs friends
    out.push(c);
  }
  return out;
}

let state = load();
function load() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { /* storage blocked */ }
  return s && s.date === today() ? s : { date: today(), counts: {}, done: [] };
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* storage blocked */ } }

export const daily = {
  /** Today's challenges with progress. */
  list() {
    if (state.date !== today()) state = load();
    return pick(state.date).map((c) => ({ ...c, count: Math.min(c.target, state.counts[c.id] || 0), done: state.done.includes(c.id) }));
  },
  doneCount() { return this.list().filter((c) => c.done).length; },
  /** Counts progress; returns challenges that were just completed. */
  bump(id, n = 1) {
    if (state.date !== today()) state = load();
    const c = pick(state.date).find((x) => x.id === id);
    if (!c || state.done.includes(id)) return [];
    state.counts[id] = c.max ? Math.max(state.counts[id] || 0, n) : (state.counts[id] || 0) + n;
    const finished = state.counts[id] >= c.target;
    if (finished) state.done.push(id);
    save();
    return finished ? [c] : [];
  },
  /** Time until new challenges, like "5h 12m". */
  resetsIn() {
    const now = new Date();
    const mid = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const m = Math.max(0, Math.round((mid - now) / 60000));
    return `${Math.floor(m / 60)}h ${m % 60}m`;
  },
};
