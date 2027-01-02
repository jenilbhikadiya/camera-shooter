// End-to-end checks for Camera Shooter. Run with `npm test`.
// Each test opens one or more headless "phones"; laser tag tests use a fake
// camera that shows a photo of a person and a local matchmaking server.
// `npm test -- solo` runs only tests whose name contains "solo".

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startServers, newPhone, closeBrowser, sleep, waitFor } from './harness.mjs';

const NO_TIPS = { 'camshooter.tips.solo': '1', 'camshooter.tips.tag': '1' };
// Lets tests reach a few game internals (appended to src/main.js only inside the tests).
const EXPOSE = 'window.__t = { get state() { return state; }, get score() { return score; }, enemies, camera, damage, gameOver, stats, spawnEnemy, pickups, dropPickup, nextWave, setWave: (v) => { wave = v; }, androidBack };';

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

const shown = (p, sel) => p.isVisible(sel);
// Desktop play captures the mouse; pressing Esc releases it, which pauses the game.
async function pauseSolo(p) {
  if (await p.evaluate(() => !!document.pointerLockElement)) await p.evaluate(() => document.exitPointerLock());
  else await p.click('#pauseBtn');
  await p.waitForSelector('#pause:not([hidden])');
}
async function noErrors(...pages) {
  const errs = pages.flatMap((p) => p.errors);
  assert.deepEqual(errs, [], 'page errors:\n' + errs.join('\n'));
}

// ---------- start screen ----------
test('start screen loads with level, loadout and no errors', async (s) => {
  const p = await newPhone(s, 'phone', { camera: false });
  await p.goto(s.url);
  await p.waitForSelector('#menu:not([hidden])');
  assert.equal(await p.textContent('#lvlNum'), '1');
  assert.equal(await p.textContent('#gunName'), 'M4A1');
  await waitFor(() => p.isHidden('#pvLoading'), 20000); // the gun model finished loading
  await p.click('#nextGun');
  assert.equal(await p.textContent('#gunName'), 'AK-74');
  await p.click('#dailyBtn');
  assert.equal(await p.locator('#dailyList li').count(), 3);
  await p.click('#dailyBack');
  await p.click('#howBtn'); await p.click('#howBack');
  await sleep(500);
  await noErrors(p);
  await p.ctx.close();
});

test('settings are saved and survive a reload', async (s) => {
  const p = await newPhone(s, 'phone', { camera: false });
  await p.goto(s.url);
  await p.click('#settingsBtn');
  await p.click('#diffChoices [data-d=hard]');
  await p.click('#perfChoices [data-p=saver]');
  await p.click('#crossChoices [data-c=green]');
  await p.click('#lefty');
  assert.equal(await p.textContent('#appVersion'), JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url))).version, 'settings shows the package.json version');
  await p.click('#settingsBack');
  await p.reload();
  const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('camshooter.settings')));
  assert.equal(saved.diff, 'hard');
  assert.equal(saved.perf, 'saver');
  assert.equal(saved.cross, 'green');
  assert.equal(saved.lefty, true);
  assert.ok(await p.evaluate(() => document.body.classList.contains('lefty')));
  await noErrors(p);
  await p.ctx.close();
});

test('badges unlock once and bad saved stats are ignored', async (s) => {
  const p = await newPhone(s, 'phone', { camera: false, storage: { 'camshooter.career': '{"tagTags":"x","tagWins":-3,"bestWave":4}' } });
  await p.goto(s.url);
  const r = await p.evaluate(async () => {
    const m = await import('./src/career.js');
    const start = m.career.get();
    const first = m.addAndCheck({ bestWave: 5, tagTags: 1 }).map((a) => a.id);
    const again = m.addAndCheck({ bestWave: 5, tagTags: 1 }).map((a) => a.id);
    return { start, first, again, end: m.career.get() };
  });
  assert.equal(r.start.tagTags, 0);
  assert.equal(r.start.tagWins, 0);
  assert.deepEqual(r.first.sort(), ['tag1', 'wave5']);
  assert.deepEqual(r.again, []);
  assert.equal(r.end.bestWave, 5);
  assert.equal(r.end.tagTags, 2);
  await noErrors(p);
  await p.ctx.close();
});

// ---------- solo ----------
test('solo: first-run tips, pause menu, quit and restart', async (s) => {
  const p = await newPhone(s, 'phone', { camera: false, expose: EXPOSE });
  await p.goto(s.url);
  await p.click('#start');
  await p.waitForSelector('#tips:not([hidden])');
  // the tips ignore taps for a moment so the Start tap can't close them
  await waitFor(async () => { await p.mouse.click(100, 100); await sleep(300); return p.isHidden('#tips'); });
  await waitFor(() => p.evaluate(() => window.__t.state === 'play'));
  await pauseSolo(p);
  assert.equal(await p.evaluate(() => window.__t.state), 'paused');
  await p.click('#pauseSettings');
  await p.click('#settingsBack');
  assert.ok(await shown(p, '#pause'), 'settings returns to the pause menu');
  await p.click('#resume');
  await waitFor(() => p.evaluate(() => window.__t.state === 'play'));
  await pauseSolo(p);
  await p.click('#quit');
  assert.ok(await shown(p, '#menu'));
  assert.ok(await p.isHidden('#hud'));
  await p.click('#start');
  await waitFor(() => p.evaluate(() => window.__t.state === 'play'));
  assert.ok(await p.isHidden('#tips'), 'tips only show once');
  await noErrors(p);
  await p.ctx.close();
});

test('solo: shooting a drone scores, game over gives XP and a top run', async (s) => {
  const p = await newPhone(s, 'phone', { camera: false, expose: EXPOSE, storage: NO_TIPS });
  await p.goto(s.url);
  await p.click('#start');
  await waitFor(() => p.evaluate(() => window.__t.state === 'play'));
  // put a drone right in front of the camera and fire at it
  await p.evaluate(() => {
    const t = window.__t;
    t.spawnEnemy('drone');
    const e = t.enemies[t.enemies.length - 1];
    const d = e.mesh.position.clone().set(0, 0, -1).applyQuaternion(t.camera.quaternion);
    e.mesh.position.copy(d.multiplyScalar(6));
    e.mesh.scale.setScalar(1);
    e.age = 1;
    for (const o of t.enemies) if (o !== e) o.mesh.position.set(0, 50, 0);
  });
  for (let i = 0; i < 6 && (await p.evaluate(() => window.__t.score)) === 0; i++) {
    await p.keyboard.press('Space');
    await sleep(150);
  }
  assert.ok(await p.evaluate(() => window.__t.score) > 0, 'drone was shot down');
  await p.evaluate(() => window.__t.gameOver());
  await p.waitForSelector('#over:not([hidden])');
  assert.match(await p.textContent('#soloXp'), /\+\d+ XP/);
  assert.equal(await p.locator('#topRuns li').count(), 1);
  await p.ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  await p.evaluate(() => { delete Navigator.prototype.share; });
  await p.click('#shareScore');
  await waitFor(() => p.evaluate(() => navigator.clipboard.readText().then((t) => /I scored [1-9]\d* and reached wave/.test(t))));
  await p.click('#overMenu');
  assert.ok(await shown(p, '#menu'));
  await p.click('#profileBtn');
  assert.ok(await shown(p, '#profile'));
  assert.match(await p.textContent('#profileSolo'), /1\s*Games/, 'the game is counted in Your stats');
  assert.match(await p.textContent('#profileSolo'), /[1-9]\d*\s*Drones shot/);
  assert.equal(await p.locator('#profileBadges li').count(), 9);
  assert.match(await p.textContent('#badgeCount'), /^\d of 9$/);
  await p.click('#profileBack');
  assert.ok(await shown(p, '#menu'));
  await noErrors(p);
  await p.ctx.close();
});

test('solo: crates, power-ups and the boss wave', async (s) => {
  const p = await newPhone(s, 'phone', { camera: false, expose: EXPOSE, storage: NO_TIPS });
  // count screen wake locks: held while playing, released on quit
  await p.addInitScript(() => {
    window.__locks = 0;
    Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => {
      window.__locks++;
      const l = new EventTarget();
      l.release = async () => { window.__locks--; l.dispatchEvent(new Event('release')); };
      return l;
    } } });
  });
  await p.goto(s.url);
  await p.click('#start');
  await waitFor(() => p.evaluate(() => window.__t.state === 'play'));
  await p.evaluate(() => { const r = Math.random; Math.random = () => 0; window.__t.dropPickup({ x: 0, y: 0, z: -6 }, 'brute'); Math.random = r; });
  assert.equal(await p.evaluate(() => window.__t.pickups.length), 1);
  assert.equal(await p.evaluate(() => window.__locks), 1, 'screen kept awake while playing');
  await p.evaluate(() => { window.__t.setWave(4); window.__t.nextWave(); });
  assert.ok(await shown(p, '#bossbar'), 'boss bar shows on wave 5');
  await pauseSolo(p);
  await p.click('#quit');
  assert.ok(await p.isHidden('#bossbar'), 'boss bar cleared after quitting');
  assert.equal(await p.evaluate(() => window.__t.pickups.length), 0, 'crates cleared after quitting');
  await waitFor(() => p.evaluate(() => window.__locks === 0));
  await noErrors(p);
  await p.ctx.close();
});

test('android back button: pauses, closes screens, exits only from the menu', async (s) => {
  const p = await newPhone(s, 'phone', { camera: false, touch: true, expose: EXPOSE, storage: NO_TIPS });
  await p.goto(s.url);
  const back = () => p.evaluate(() => { let exited = false; window.__t.androidBack(() => { exited = true; }); return exited; });
  await p.click('#settingsBtn');
  assert.equal(await back(), false);
  assert.ok(await shown(p, '#menu'), 'Back closes Settings');
  await p.click('#start');
  await waitFor(() => p.evaluate(() => window.__t.state === 'play'));
  await back();
  assert.ok(await shown(p, '#pause'), 'Back pauses the game');
  await back();
  await waitFor(() => p.evaluate(() => window.__t.state === 'play'));
  await p.click('#pauseBtn');
  await p.click('#quit');
  assert.equal(await back(), true, 'Back on the menu exits the app');
  await noErrors(p);
  await p.ctx.close();
});

// ---------- laser tag ----------
async function makeRoom(s, opts = {}) {
  const H = await newPhone(s, 'host', { touch: true, viewport: { width: 390, height: 844 }, storage: NO_TIPS, ...opts });
  const G = await newPhone(s, 'guest', { touch: true, viewport: { width: 390, height: 844 }, storage: NO_TIPS, ...opts });
  await H.goto(s.url);
  await H.click('#tagBtn');
  await H.fill('#pname', 'Host');
  await H.click('#swatches [data-c=red]');
  await H.click('#create');
  await H.waitForSelector('#lobby:not([hidden])', { timeout: 60000 });
  await H.waitForSelector('#qr svg');
  const code = await H.textContent('#roomCode');
  // the guest uses the invite link
  await G.goto(s.url + '#join=' + code);
  assert.ok(await shown(G, '#tagSetup'), 'invite link opens the join screen');
  assert.equal(await G.inputValue('#code'), code);
  await G.fill('#pname', 'Guest');
  await G.click('#swatches [data-c=blue]');
  await G.click('#join');
  await G.waitForSelector('#lobby:not([hidden])', { timeout: 60000 });
  await waitFor(() => H.evaluate(() => !document.getElementById('startRound').disabled));
  return { H, G, code };
}
async function fireUntil(page, cond, max = 40) {
  for (let i = 0; i < max && !(await cond()); i++) {
    await page.touchscreen.tap(195, 600);
    await sleep(180);
  }
}

test('laser tag: invite link, a full round, XP and next round wins tally', async (s) => {
  const { H, G } = await makeRoom(s);
  await H.click('#startRound');
  await H.waitForSelector('#hud:not([hidden])');
  await sleep(3600); // countdown

  await fireUntil(H, () => H.isVisible('#tagEnd'));
  await H.waitForSelector('#tagEnd:not([hidden])', { timeout: 15000 });
  await G.waitForSelector('#tagEnd:not([hidden])', { timeout: 15000 });
  assert.equal(await H.textContent('#endTitle'), 'You win!');
  assert.equal(await G.textContent('#endTitle'), 'Host wins');
  assert.match(await G.textContent('#tagXp'), /\+25 XP/);
  assert.match(await G.textContent('#endList'), /1 win/);
  const c = await G.evaluate(() => JSON.parse(localStorage.getItem('camshooter.career')));
  assert.equal(c.tagRounds, 1, 'the round is counted in the guest stats');
  assert.equal(c.tagWins, 0);
  const hc = await H.evaluate(() => JSON.parse(localStorage.getItem('camshooter.career')));
  assert.ok(hc.tagWins === 1 && hc.tagTags >= 1, 'host got the win and the tag');
  await G.ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  await G.evaluate(() => { delete Navigator.prototype.share; });
  await G.click('#shareResult');
  await waitFor(() => G.evaluate(() => navigator.clipboard.readText().then((t) => /tagged 0 players in a round/.test(t))));
  await H.click('#nextRound');
  await G.waitForSelector('#hud:not([hidden])', { timeout: 15000 });
  await noErrors(H, G);
  await H.ctx.close(); await G.ctx.close();
});

test('laser tag: host leaving mid deathmatch is handled on both phones', async (s) => {
  const { H, G } = await makeRoom(s);
  await H.click('#modeChoices [data-m=dm]');
  await waitFor(async () => (await G.textContent('#modeInfo')).includes('Respawn'));
  await H.click('#startRound');
  await H.waitForSelector('#hud:not([hidden])');
  await sleep(3600);
  await fireUntil(H, () => G.evaluate(() => document.body.classList.contains('dead')));
  assert.ok(await G.evaluate(() => document.body.classList.contains('dead')), 'guest was tagged out');
  await H.click('#leaveGame');
  await G.waitForSelector('#tagSetup:not([hidden])', { timeout: 15000 });
  assert.match(await G.textContent('#tagStatus'), /host left/i);
  await sleep(8000); // past the respawn timer and a host tick: must not throw
  assert.ok(await shown(H, '#tagSetup'));
  assert.ok(await H.isHidden('#hud'));
  await noErrors(H, G);
  await H.ctx.close(); await G.ctx.close();
});

test('laser tag: a guest leaving the lobby updates the host', async (s) => {
  const { H, G } = await makeRoom(s);
  assert.equal(await H.locator('#lobbyList li').count(), 2);
  await H.ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  await H.click('#roomCode');
  await waitFor(async () => (await H.evaluate(() => navigator.clipboard.readText())) === (await H.textContent('#roomCode')));
  await G.click('#leaveLobby');
  await waitFor(async () => (await H.locator('#lobbyList li').count()) === 1, 15000);
  assert.ok(await H.evaluate(() => document.getElementById('startRound').disabled));
  await noErrors(H, G);
  await H.ctx.close(); await G.ctx.close();
});

test('laser tag: a third player with the same top colour gets a warning', async (s) => {
  const { H, G, code } = await makeRoom(s);
  assert.ok(await H.isHidden('#lobbyClash'), 'no warning for two players');
  const T = await newPhone(s, 'third', { touch: true, viewport: { width: 390, height: 844 }, storage: NO_TIPS });
  await T.goto(s.url + '#join=' + code);
  await T.click('#swatches [data-c=red]');
  await T.click('#join');
  await T.waitForSelector('#lobby:not([hidden])', { timeout: 60000 });
  await waitFor(async () => (await H.locator('#lobbyList li').count()) === 3, 15000);
  assert.ok(await shown(H, '#lobbyClash'), 'host sees the colour warning');
  assert.ok(await shown(T, '#lobbyClash'), 'new player sees the colour warning');
  // the new player fixes it from the lobby
  await T.click('#lobbySwatches [data-c=green]');
  await waitFor(() => H.isHidden('#lobbyClash'), 15000);
  await waitFor(() => T.isHidden('#lobbyClash'), 15000);
  assert.equal(await T.evaluate(() => localStorage.getItem('camshooter.colour')), 'green');
  assert.equal(await H.locator('#lobbyList li').count(), 3, 'changing colour does not add a player');
  await noErrors(H, G, T);
  await H.ctx.close(); await G.ctx.close(); await T.ctx.close();
});

test('laser tag: the camera comes back after the app was in the background', async (s) => {
  const H = await newPhone(s, 'host', { touch: true, viewport: { width: 390, height: 844 }, storage: NO_TIPS });
  await H.goto(s.url);
  await H.click('#tagBtn');
  await H.click('#create');
  await H.waitForSelector('#lobby:not([hidden])', { timeout: 60000 });
  const live = () => H.evaluate(() => !!document.getElementById('cam').srcObject?.getVideoTracks().some((t) => t.readyState === 'live'));
  assert.ok(await live());
  // the phone stopped the camera while the app was hidden
  await H.evaluate(() => { for (const t of document.getElementById('cam').srcObject.getTracks()) t.stop(); document.dispatchEvent(new Event('visibilitychange')); });
  await waitFor(live, 10000);
  await noErrors(H);
  await H.ctx.close();
});

test('laser tag: a wrong room code shows a clear message', async (s) => {
  const G = await newPhone(s, 'guest', { storage: NO_TIPS });
  await G.goto(s.url);
  await G.click('#tagBtn');
  await G.click('#join');
  assert.match(await G.textContent('#tagStatus'), /room code/i);
  await G.ctx.setOffline(true);
  await G.fill('#code', 'ZZZZ');
  await G.click('#join');
  assert.match(await G.textContent('#tagStatus'), /offline/i, 'offline is reported straight away');
  await G.ctx.setOffline(false);
  await G.click('#join');
  await waitFor(async () => /No room/i.test(await G.textContent('#tagStatus')), 40000);
  assert.ok(await G.isEnabled('#join'), 'Join can be tried again');
  await G.ctx.close();
});

// ---------- web app ----------
test('offline: the game opens again with no network after one visit', async (s) => {
  const p = await newPhone(s, 'phone', { camera: false, serviceWorkers: 'allow' });
  await p.goto(s.url);
  await waitFor(() => p.evaluate(() => navigator.serviceWorker?.controller || navigator.serviceWorker.ready.then(() => true)));
  await p.reload();
  await waitFor(() => p.evaluate(() => !!navigator.serviceWorker.controller));
  await sleep(1500);
  await p.ctx.setOffline(true);
  await p.reload();
  await p.waitForSelector('#menu:not([hidden])');
  assert.equal(await p.textContent('#gunName'), 'M4A1');
  await p.ctx.close();
});

// ---------- runner ----------
const only = process.argv[2];
const list = only ? tests.filter((t) => t.name.includes(only)) : tests;
const servers = await startServers();
let failed = 0;
for (const t of list) {
  const t0 = Date.now();
  try {
    let timer;
    await Promise.race([
      t.fn(servers),
      new Promise((_, bad) => { timer = setTimeout(() => bad(new Error('Test took longer than 3 minutes')), 180000); }),
    ]);
    clearTimeout(timer);
    console.log(`  ✓ ${t.name} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  } catch (e) {
    failed++;
    console.log(`  ✗ ${t.name}\n    ${String(e?.stack || e).split('\n').slice(0, 6).join('\n    ')}`);
  }
}
await closeBrowser();
servers.close();
console.log(failed ? `\n${failed} of ${list.length} failed` : `\nAll ${list.length} passed`);
process.exit(failed ? 1 : 0);
