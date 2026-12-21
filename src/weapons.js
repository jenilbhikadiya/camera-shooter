// The guns. Shared by the game (feel, ammo, models) and by the laser tag host
// (damage), so every phone in a room agrees on what each gun does.
//
// Models are CC0 (public domain), see assets/guns/CREDITS.md.
//   file      model in assets/guns/
//   rotY      turns the model so its barrel points away from you (-Z)
//   length    real length in metres the model is scaled to
//   muzzleY   barrel height as a fraction of the model's height (for the flash)
//   view      where it is held: [x, y, z] for portrait (p) and landscape (l);
//             the game turns it so the barrel points at the crosshair
//   shot      recorded gunshot in assets/sounds/ (and its playback rate)
//   steps     reload: which recorded sound plays at what point (0..1 of the reload),
//             and what the animation does there: 'out' magazine out, 'in' magazine in,
//             'bolt' charging handle / bolt / slide

export const WEAPONS = [
  {
    id: 'm4a1', name: 'M4A1', kind: 'Assault rifle', file: 'm4a1.glb',
    auto: true, rpm: 650, mag: 30, reload: 1.9, body: 12, head: 26,
    kick: 0.45, sound: 'rifle', shot: ['ak47_shot_2', 1.12],
    steps: [['out', 0.14], ['in', 0.56], ['bolt', 0.78]], length: 0.84, rotY: 0, muzzleY: 0.74,
    hide: ['Foregrip', 'OpticMount', 'Suppressor', 'SpareMagazine'], magNode: 'Magazine', handleNode: 'ChargingHandle',
    view: { p: [0.1, -0.19, -0.46], l: [0.19, -0.15, -0.42] },
  },
  {
    id: 'ak74', name: 'AK-74', kind: 'Assault rifle', file: 'ak74.glb',
    auto: true, rpm: 560, mag: 30, reload: 2.1, body: 14, head: 30,
    kick: 0.65, sound: 'ak', shot: ['ak47_shot_1', 1],
    steps: [['out', 0.14], ['in', 0.56], ['bolt', 0.78]], length: 0.88, rotY: Math.PI / 2, muzzleY: 0.8,
    view: { p: [0.1, -0.19, -0.47], l: [0.19, -0.15, -0.43] },
  },
  {
    id: 'awm', name: 'AWM', kind: 'Sniper rifle', file: 'awm.glb',
    auto: false, rpm: 45, mag: 5, reload: 2.6, body: 55, head: 100,
    kick: 1.2, sound: 'sniper', scope: 3, shot: ['sniper_shot', 1],
    steps: [['bolt', 0.1], ['out', 0.3], ['in', 0.6], ['bolt', 0.84]], length: 1.15, rotY: Math.PI / 2, muzzleY: 0.72,
    view: { p: [0.11, -0.2, -0.55], l: [0.2, -0.16, -0.5] },
  },
  {
    id: 'p226', name: 'P226', kind: 'Pistol', file: 'p226.glb',
    auto: false, rpm: 400, mag: 15, reload: 1.1, body: 15, head: 34,
    kick: 0.7, sound: 'pistol', shot: ['pistol_shot_1', 1.05],
    steps: [['out', 0.12], ['in', 0.55], ['slide', 0.8]], length: 0.2, rotY: Math.PI / 2, muzzleY: 0.85,
    view: { p: [0.055, -0.1, -0.42], l: [0.1, -0.085, -0.38] },
  },
];

export const weaponById = (id) => WEAPONS.find((w) => w.id === id) || WEAPONS[0];
/** Shortest gap between two hits the host accepts from one player with this gun. */
export const minHitGap = (w) => Math.round((60000 / w.rpm) * 0.7);
