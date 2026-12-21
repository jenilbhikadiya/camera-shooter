// Player level: XP earned in solo and laser tag, kept on this phone.
// Levels unlock gun finishes (paint jobs) for every gun.

const XP_KEY = 'camshooter.xp';
const FINISH_KEY = 'camshooter.finish';

export const FINISHES = [
  { id: 'stock', name: 'Factory', level: 1, swatch: '#2a2d33' },
  { id: 'desert', name: 'Desert', level: 2, tint: 0xc9a77a, swatch: '#c9a77a' },
  { id: 'olive', name: 'Olive drab', level: 4, tint: 0x6f7d45, swatch: '#6f7d45' },
  { id: 'arctic', name: 'Arctic', level: 6, tint: 0xdfe6ea, swatch: '#dfe6ea' },
  { id: 'crimson', name: 'Crimson', level: 9, tint: 0xb3262a, swatch: '#b3262a' },
  { id: 'gold', name: 'Gold', level: 12, tint: 0xe0b14a, gold: true, swatch: 'linear-gradient(135deg,#fff0b3,#d4a537 45%,#8a6516)' },
];

/** XP needed to go from `level` to the next one. */
export const needFor = (level) => 200 + level * 100;

export function levelInfo(xp) {
  let level = 1, into = Math.max(0, xp | 0);
  while (into >= needFor(level)) { into -= needFor(level); level++; }
  return { level, into, need: needFor(level) };
}

const read = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } };

export const progress = {
  xp: () => +read(XP_KEY, 0) || 0,
  info() { return levelInfo(this.xp()); },
  /** Adds XP; returns { gained, before, after, unlocked: [finishes] }. */
  add(gained) {
    const before = this.info();
    write(XP_KEY, String(this.xp() + Math.max(0, Math.round(gained))));
    const after = this.info();
    const unlocked = FINISHES.filter((f) => f.level > before.level && f.level <= after.level);
    return { gained: Math.round(gained), before, after, unlocked };
  },
  finish() {
    const f = FINISHES.find((x) => x.id === read(FINISH_KEY, 'stock'));
    return f && f.level <= this.info().level ? f : FINISHES[0];
  },
  setFinish(id) { write(FINISH_KEY, id); },
};
