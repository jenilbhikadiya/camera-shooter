// Laser tag: real people through the camera, many phones in one room.
//
// Each phone finds people in its own camera feed (vision.js). When you fire
// with the crosshair on someone, this phone works out who it is: with one
// opponent left it is them, otherwise the opponent whose chosen top colour is
// closest to what the camera sees. The hit goes to the host phone (net.js),
// which keeps everyone's health and tells every phone what happened.

import { loadVision, detectPeople, COLOURS, colourById, colourDistance } from './vision.js';
import { hostRoom, joinRoom } from './net.js';
import { weaponById, minHitGap } from './weapons.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ADJ = ['Swift', 'Sly', 'Bold', 'Neon', 'Turbo', 'Silent', 'Rapid', 'Lucky', 'Fierce', 'Sneaky', 'Ice', 'Blaze', 'Ghost', 'Hyper'];
const NOUN = ['Fox', 'Hawk', 'Wolf', 'Tiger', 'Viper', 'Cobra', 'Shark', 'Panda', 'Raven', 'Lynx', 'Bolt', 'Ninja', 'Comet', 'Yeti'];
const pick = (a) => a[Math.floor(Math.random() * a.length)];
/** A fun default name like "NeonFox42" (always 12 characters or fewer). */
export function randomName() {
  const base = (pick(ADJ) + pick(NOUN)).slice(0, 10);
  return base + Math.floor(10 + Math.random() * 90);
}

export function initTag(api) {
  // api: { video, startCamera, enterPlay, exitToMenu, sfx, buzz, toast, flash, hitmark }
  const ov = $('ov');
  const g = ov.getContext('2d');

  let net = null;          // room connection
  let isHost = false;
  let myId = null;
  let room = { phase: 'lobby', players: [], winner: null, startAt: 0 };
  let people = [];         // latest detections with identity guesses
  let lastDetect = 0;
  let active = false;      // camera view running
  let countdownTimer = 0;
  let streak = 0; // your eliminations this round without being taken out
  const STREAKS = ['', '', 'Double kill', 'Triple kill', 'Multi kill', 'Unstoppable'];

  // Host-only state
  const hp = { players: new Map(), lastHit: new Map(), phase: 'lobby', winner: null, startAt: 0 };

  // ---------- setup panel ----------
  let colour = 'red';
  $('reroll').addEventListener('click', () => { $('pname').value = randomName(); });
  try {
    $('pname').value = localStorage.getItem('camshooter.name') || '';
    colour = localStorage.getItem('camshooter.colour') || 'red';
  } catch { /* storage blocked */ }
  if (!$('pname').value) $('pname').value = randomName();
  $('swatches').innerHTML = COLOURS.map((c) =>
    `<button type="button" role="radio" aria-label="${c.label}" data-c="${c.id}" style="background:rgb(${c.rgb})"></button>`).join('');
  const paintSwatches = () => {
    for (const b of $('swatches').children) b.setAttribute('aria-checked', String(b.dataset.c === colour));
  };
  paintSwatches();
  $('swatches').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) { colour = b.dataset.c; paintSwatches(); }
  });
  const status = (t) => { $('tagStatus').textContent = t; };
  const show = (id) => {
    for (const p of ['menu', 'tagSetup', 'lobby', 'tagEnd', 'over']) $(p).hidden = p !== id;
  };

  $('tagBtn').addEventListener('click', () => { status(''); show('tagSetup'); });
  $('tagBack').addEventListener('click', () => show('menu'));
  $('create').addEventListener('click', () => connect(true));
  $('join').addEventListener('click', () => connect(false));
  $('code').addEventListener('keydown', (e) => { if (e.key === 'Enter') connect(false); });

  function myName() {
    const n = $('pname').value.trim().slice(0, 12) || randomName();
    $('pname').value = n;
    try {
      localStorage.setItem('camshooter.name', n);
      localStorage.setItem('camshooter.colour', colour);
    } catch { /* storage blocked */ }
    return n;
  }

  async function connect(host) {
    const code = $('code').value.trim().toUpperCase();
    if (!host && code.length !== 4) { status('Type the 4-letter room code first.'); return; }
    const name = myName();
    const btns = [$('create'), $('join')];
    btns.forEach((b) => { b.disabled = true; });
    try {
      status('Starting camera…');
      const camOk = await api.startCamera();
      if (!camOk) {
        throw new Error('Laser tag needs the camera. Allow camera access, and open the game over https (the GitHub Pages link).');
      }
      await loadVision(status);
      status(host ? 'Creating room…' : 'Joining room…');
      if (host) {
        isHost = true;
        net = await hostRoom({ onMessage: hostOnMessage, onLeave: hostOnLeave });
        myId = net.id;
        hp.players.clear();
        hp.phase = 'lobby';
        hostAddPlayer(myId, name, colour);
      } else {
        isHost = false;
        net = await joinRoom(code, { onMessage: clientOnMessage, onClose: () => leave('The host left the room.') });
        myId = net.id;
        net.send({ t: 'join', name, colour });
      }
      status('');
      $('roomCode').textContent = host ? net.code : code;
      show('lobby');
      renderLobby();
    } catch (e) {
      console.warn(e);
      status(e?.message || 'Something went wrong. Try again.');
      if (net) { net.close(); net = null; }
    } finally {
      btns.forEach((b) => { b.disabled = false; });
    }
  }

  // ---------- host logic ----------
  function hostSnapshot() {
    return {
      t: 'state',
      phase: hp.phase,
      winner: hp.winner,
      startAt: hp.startAt,
      players: [...hp.players.values()],
    };
  }
  function hostSync() {
    const s = hostSnapshot();
    net.broadcast(s);
    onState(s);
  }
  function hostAddPlayer(id, name, col) {
    const inGame = hp.phase === 'play';
    hp.players.set(id, {
      id, name: String(name || 'Player').slice(0, 12), colour: colourById(col).id,
      hp: inGame ? 0 : 100, alive: !inGame, kills: 0,
    });
    hostSync();
  }
  function hostOnMessage(from, msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'join') hostAddPlayer(from, msg.name, msg.colour);
    else if (msg.t === 'hit') hostHit(from, msg.to, !!msg.head, msg.w);
  }
  function hostOnLeave(id) {
    const p = hp.players.get(id);
    if (!p) return;
    hp.players.delete(id);
    net.broadcast({ t: 'event', kind: 'left', name: p.name });
    api.toast(`${p.name} left`);
    hostCheckWin();
    hostSync();
  }
  function hostHit(from, to, head, weaponId) {
    const w = weaponById(weaponId);
    if (hp.phase !== 'play' || Date.now() < hp.startAt) return;
    const a = hp.players.get(from), b = hp.players.get(to);
    if (!a || !b || a === b || !a.alive || !b.alive) return;
    const now = Date.now();
    if (now - (hp.lastHit.get(from) || 0) < minHitGap(w)) return;
    hp.lastHit.set(from, now);
    const dmg = head ? w.head : w.body;
    b.hp = Math.max(0, b.hp - dmg);
    const ev = { t: 'event', kind: 'hit', from, to, dmg, head, w: w.id, out: b.hp === 0 };
    if (b.hp === 0) {
      b.alive = false; a.kills++;
      if (!hp.firstBlood) { hp.firstBlood = true; ev.first = true; }
    }
    net.broadcast(ev);
    onEvent(ev);
    hostCheckWin();
    hostSync();
  }
  function hostCheckWin() {
    if (hp.phase !== 'play') return;
    const alive = [...hp.players.values()].filter((p) => p.alive);
    if (alive.length <= 1 && hp.players.size >= 1) {
      hp.phase = 'end';
      hp.winner = alive[0]?.id || null;
    }
  }
  function hostStart() {
    if (hp.players.size < 2) return;
    for (const p of hp.players.values()) { p.hp = 100; p.alive = true; }
    hp.phase = 'play';
    hp.firstBlood = false;
    hp.winner = null;
    hp.startAt = Date.now() + 3200;
    hostSync();
  }
  $('startRound').addEventListener('click', hostStart);
  $('nextRound').addEventListener('click', hostStart);

  // ---------- client logic ----------
  function clientOnMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.t === 'state') onState(msg);
    else if (msg.t === 'event') onEvent(msg);
  }

  // ---------- shared: react to room state & events ----------
  function onState(s) {
    const prev = room.phase;
    // Host clock may differ from ours: convert start time to "ms from now" once.
    room = { ...s, players: Array.isArray(s.players) ? s.players : [] };
    if (room.phase === 'lobby') { show('lobby'); renderLobby(); }
    if (room.phase === 'play') {
      if (prev !== 'play') startPlay(isHost ? s.startAt - Date.now() : 3200);
      renderHud();
    }
    if (room.phase === 'end') {
      if (prev !== 'end') endRound();
      renderEnd();
    }
  }
  const nameOf = (id) => room.players.find((p) => p.id === id)?.name || 'Someone';

  function onEvent(ev) {
    if (ev.kind === 'left') { api.toast(`${ev.name} left`); return; }
    if (ev.kind !== 'hit') return;
    if (ev.out) api.feedLine(nameOf(ev.from), weaponById(ev.w).name, nameOf(ev.to), ev.head, ev.from === myId || ev.to === myId);
    if (ev.to === myId) {
      api.flash();
      api.sfx.hurt();
      api.buzz(ev.out ? [100, 60, 200] : [60, 40, 60]);
      api.toast(ev.out ? `${nameOf(ev.from)} got you with the ${weaponById(ev.w).name}!` : `Hit by ${nameOf(ev.from)}${ev.head ? ' (headshot)' : ''}`);
    } else if (ev.from === myId) {
      api.hitmark(ev.dmg, ev.head, ev.out);
      api.sfx.hit();
      if (ev.out) {
        api.sfx.boom();
        streak++;
        const big = ev.first ? 'First blood' : STREAKS[Math.min(streak, STREAKS.length - 1)];
        api.callout(big || 'Eliminated', `${nameOf(ev.to)}${ev.head ? ' · headshot' : ''}`);
      }
    } else if (ev.out) {
      api.toast(`${nameOf(ev.from)} took out ${nameOf(ev.to)}`);
    }
  }

  function renderLobby() {
    const list = room.players;
    $('lobbyList').innerHTML = list.map((p) =>
      `<li><span class="dot" style="background:rgb(${colourById(p.colour).rgb})"></span>${esc(p.name)}${p.id === myId ? ' (you)' : ''}</li>`).join('');
    $('startRound').hidden = !isHost;
    $('startRound').disabled = list.length < 2;
    $('lobbyWait').textContent = isHost
      ? (list.length < 2 ? 'Waiting for at least one more player…' : 'Everyone in? Start when ready.')
      : 'Waiting for the host to start…';
  }

  function renderHud() {
    const me = room.players.find((p) => p.id === myId);
    $('plist').innerHTML = room.players.filter((p) => p.id !== myId).map((p) =>
      `<div class="p${p.alive ? '' : ' out'}"><span class="dot" style="background:rgb(${colourById(p.colour).rgb})"></span>${esc(p.name)}<i style="width:${p.hp}%"></i></div>`).join('');
    const bar = $('hp');
    const h = me ? me.hp : 0;
    bar.style.width = h + '%';
    bar.classList.toggle('low', h <= 35);
    api.setLowHealth(me && me.alive ? h : 0);
    $('hpLabel').textContent = me && !me.alive ? "You're out, spectating" : 'Your health';
    document.body.classList.toggle('dead', !!me && !me.alive);
  }

  function renderEnd() {
    const w = room.players.find((p) => p.id === room.winner);
    $('endTitle').textContent = !w ? 'Round over' : w.id === myId ? 'You win!' : `${w.name} wins`;
    $('myStats').innerHTML = api.statsHtml();
    const sorted = [...room.players].sort((a, b) => b.kills - a.kills);
    $('endList').innerHTML = sorted.map((p) =>
      `<li><span class="dot" style="background:rgb(${colourById(p.colour).rgb})"></span>${esc(p.name)}${p.id === myId ? ' (you)' : ''}<small>${p.kills} ${p.kills === 1 ? 'tag' : 'tags'}</small></li>`).join('');
    $('nextRound').hidden = !isHost;
    $('nextRound').disabled = room.players.length < 2;
    $('endWait').textContent = isHost ? '' : 'Waiting for the host to start the next round…';
  }

  function startPlay(msUntilStart) {
    streak = 0;
    api.resetStats();
    show(null);
    active = true;
    api.enterPlay();
    renderHud();
    let n = Math.max(1, Math.round(msUntilStart / 1000));
    clearInterval(countdownTimer);
    api.toast(String(n));
    countdownTimer = setInterval(() => {
      n--;
      if (n > 0) api.toast(String(n));
      else { api.toast('Go!'); api.sfx.wave(); clearInterval(countdownTimer); }
    }, 1000);
  }
  function endRound() {
    clearInterval(countdownTimer);
    api.setLowHealth(0);
    document.body.classList.remove('dead');
    api.pausePlay();
    show('tagEnd');
  }

  function leave(reason) {
    clearInterval(countdownTimer);
    if (net) { net.close(); net = null; }
    active = false;
    room = { phase: 'lobby', players: [], winner: null, startAt: 0 };
    document.body.classList.remove('dead');
    g.clearRect(0, 0, ov.width, ov.height);
    api.exitToMenu();
    show('tagSetup');
    status(reason || '');
  }
  $('leaveLobby').addEventListener('click', () => leave());
  $('leaveEnd').addEventListener('click', () => leave());
  $('leaveGame').addEventListener('click', () => leave());

  // ---------- who is that? ----------
  function identify(person) {
    const opponents = room.players.filter((p) => p.alive && p.id !== myId);
    if (!opponents.length) return null;
    if (opponents.length === 1) return opponents[0];
    if (!person.rgb) return null;
    let best = null, bestD = Infinity;
    for (const p of opponents) {
      const d = colourDistance(person.rgb, p.colour);
      if (d < bestD) { bestD = d; best = p; }
    }
    return best;
  }

  const inBox = (b, x, y) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;
  function targetAtCrosshair() {
    const cx = innerWidth / 2, cy = innerHeight / 2;
    let best = null, area = 0;
    for (const p of people) {
      if (!inBox(p.box, cx, cy)) continue;
      const a = (p.box.x1 - p.box.x0) * (p.box.y1 - p.box.y0);
      if (a > area) { area = a; best = p; } // the nearest (biggest) person wins
    }
    return best ? { person: best, head: inBox(best.head, cx, cy) } : null;
  }

  // Called by the game when the player fires (ammo and gun effects are handled there).
  function shoot(w) {
    const me = room.players.find((p) => p.id === myId);
    if (!me?.alive || room.phase !== 'play') return;
    const t = targetAtCrosshair();
    if (!t) return;
    const who = t.person.who;
    if (!who) { api.toast('Get their top in view'); return; }
    if (isHost) hostHit(myId, who.id, t.head, w.id);
    else net.send({ t: 'hit', to: who.id, head: t.head, w: w.id });
  }

  // ---------- per-frame: detect & draw ----------
  function resize() {
    const dpr = Math.min(devicePixelRatio, 2);
    ov.width = innerWidth * dpr;
    ov.height = innerHeight * dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  addEventListener('resize', resize);
  resize();

  function update(now) {
    if (!active) return;
    if (now - lastDetect > 60) {
      lastDetect = now;
      try {
        const found = detectPeople(api.video, now);
        if (found) {
          people = found;
          for (const p of people) p.who = identify(p);
        }
      } catch (e) { console.warn(e); }
    }
    draw();
  }

  function draw() {
    g.clearRect(0, 0, innerWidth, innerHeight);
    const t = targetAtCrosshair();
    $('cross').classList.toggle('lock', !!t);
    for (const p of people) {
      const locked = t && t.person === p;
      const b = p.box;
      const col = locked ? '#ff3b2f' : p.who ? `rgb(${colourById(p.who.colour).rgb})` : '#ffffffcc';
      brackets(b, col, locked ? 4 : 3);
      if (locked && t.head) brackets(p.head, '#ffd23f', 3);
      // name tag + health bar above the head
      const w = 120, x = (b.x0 + b.x1) / 2 - w / 2, y = Math.max(84, b.y0 - 34); // stay below the HUD
      g.fillStyle = 'rgba(10,12,18,.65)';
      roundRect(x, y, w, 28, 8); g.fill();
      g.fillStyle = '#fff';
      g.font = '600 13px "Chakra Petch", system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillText(p.who ? p.who.name : '?', x + w / 2, y + 13);
      const hpv = p.who ? p.who.hp : 0;
      g.fillStyle = 'rgba(255,255,255,.2)';
      g.fillRect(x + 8, y + 18, w - 16, 5);
      g.fillStyle = hpv <= 35 ? '#ff4d2e' : '#3ee08f';
      g.fillRect(x + 8, y + 18, (w - 16) * hpv / 100, 5);
    }
  }
  function brackets(b, col, lw) {
    const L = Math.min(28, (b.x1 - b.x0) / 3, (b.y1 - b.y0) / 3);
    g.strokeStyle = col; g.lineWidth = lw; g.lineCap = 'round';
    g.beginPath();
    for (const [x, y, dx, dy] of [[b.x0, b.y0, 1, 1], [b.x1, b.y0, -1, 1], [b.x0, b.y1, 1, -1], [b.x1, b.y1, -1, -1]]) {
      g.moveTo(x, y + dy * L); g.lineTo(x, y); g.lineTo(x + dx * L, y);
    }
    g.stroke();
  }
  function roundRect(x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }

  return { shoot, update, isActive: () => active };
}
