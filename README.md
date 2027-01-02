# Camera shooter

Laser tag through your phone camera. Everyone opens the game on their phone, joins the same room with a 4-letter code, and shoots each other for real: point the crosshair at a person and tap.

## Laser tag (multiplayer)

- **Body tracking:** each phone finds people in its camera feed with MediaPipe's pose model and draws brackets, the player's name and their health bar over them.
- **Guns:** four realistic guns, tap the gun name in the bottom bar (or press 1 to 4) to switch. Hold Fire for automatic fire on the rifles.

  | Gun | Type | Fire | Magazine | Body / head damage |
  | --- | --- | --- | --- | --- |
  | M4A1 | Assault rifle | Automatic, 650 rpm | 30 | 12 / 26 |
  | AK-74 | Assault rifle | Automatic, 560 rpm | 30 | 14 / 30 |
  | AWM | Sniper rifle | Bolt action | 5 | 55 / 100 |
  | P226 | Pistol | Semi-automatic | 15 | 15 / 34 |

- **Hits:** damage depends on the gun (above); a headshot does more. At 0 health you're out and spectate; last player standing wins the round. Every phone shows everyone's health live.
- **Rooms:** one phone taps *Create room* and gets a code; the others type it and *Join*, scan the QR code in the lobby, or open the shared invite link (`…/#join=CODE`), which fills in the code for them. Phones connect directly over WebRTC (PeerJS), with the creating phone acting as host. No server of your own is needed.
- **Who did I hit?** With one opponent left, it's them. With more, each player picks the colour of their top when joining, and the phone matches the colour it sees on the person's torso. Wear clearly different colours for 3+ players.
- **Needs:** camera permission and internet (the body-tracking model and matchmaking load online). Phones on the same Wi-Fi connect most reliably.

## Solo practice vs drones

Blocky drones fly into your room in waves; move the phone (gyroscope) or drag to aim, tap to shoot, red edge arrows show drones behind you. On a computer, or with no camera, you play in a 3D practice room with mouse aim (Space shoots, R reloads, C recenters, Esc or P pauses).

Every 5th wave brings a boss, the Mothership, with its own health bar; brutes show a health bar too. When a drone reaches you, a red arc around the crosshair shows where it came from. Your top 5 runs are kept on the phone.

Downed drones sometimes drop a glowing crate; shoot it to collect it: green is a med kit (+30 health), orange is double damage for 10 seconds, blue slows the drones for 7 seconds. Brutes drop crates more often.

## Levels and gun finishes

Every match earns XP: in solo 10 per drone, 5 per headshot and 50 per wave cleared; in laser tag 25 for playing, 50 per tag and 100 for a win. Your level shows on the start screen, and levels unlock paint finishes for all guns: Desert (2), Olive drab (4), Arctic (6), Crimson (9) and Gold (12). Pick one under the gun preview. Progress is kept on the phone.

## Daily challenges

Tap *Daily* on the start screen: three goals a day (for example "Down 25 drones", "Land 10 headshots", "Tag 3 players"), the same for everyone on that date, each worth 150 XP. At most one needs friends for laser tag. They reset at midnight.

## Settings

Screen orientation, sound volume, drag/mouse aim speed, vibration, left-handed controls, solo difficulty (Easy, Normal, Hard; Hard earns 1.5x XP), graphics (High, Balanced, Battery saver) and crosshair colour. All are remembered on the phone.

## Play it on the web

The page has no build step, so GitHub Pages serves it straight from `main`:
**https://jenilbhikadiya.github.io/camera-shooter/**

Open it on your phone, tap Start, and allow camera and motion. Browsers only give a page the camera and motion sensors over https, which GitHub Pages provides. On iPhone, Safari asks for motion permission after you tap Start.

## Run locally

```bash
npm install
npm run dev        # https://<your-computer-ip>:5173 on your phone (accept the self-signed certificate)
```

## Tests

Run these before every release:

```
npm install
npm test            # all checks, about 4 minutes
npm test -- solo    # only checks whose name contains "solo"
```

The checks open headless phones in Chromium (Playwright), start a local
matchmaking server, and use a fake camera that shows a photo of a person
(`tests/fixtures/person.jpg`, NASA, public domain). They cover the start
screen, settings, solo play (tips, pause, scoring, game over, Your stats, crates, boss
wave), laser tag between two phones (invite link, a full round, next round,
a guest leaving, the host leaving mid-match, a top-colour clash, a wrong room code) and opening
the game offline, plus the Android back button logic. If Chromium is missing, run `npx playwright install chromium`.

## Mobile app (Capacitor, iOS and Android)

The same game is wrapped as a native app with [Capacitor](https://capacitorjs.com). The `ios/` and `android/` projects are already generated, with camera and motion permissions set (`ios/App/App/Info.plist`, `android/app/src/main/AndroidManifest.xml`).

Requirements: Node 22+, Xcode 16+ for iOS, Android Studio for Android.

```bash
npm install
npm run ios        # builds the web code, syncs it, opens Xcode; pick your iPhone and press Run
npm run android    # same for Android Studio
```

After changing anything in `src/` or `index.html`, run `npm run cap:sync` to copy it into both apps.

The apps open in **landscape**. Players can switch to portrait in **Settings** on the start screen (remembered on the phone). This uses `@capacitor/screen-orientation`; Android starts as `sensorLandscape`, and iOS lists landscape first, has `UIRequiresFullScreen` so iPads can lock too, and forwards the lock in `AppDelegate.swift`. On the web the page follows the phone unless a player picks an orientation in Settings.

## Files

| Path | What it is |
| --- | --- |
| `index.html` | Page, HUD and menus. An import map loads three.js, MediaPipe and PeerJS from a CDN when served without a build. |
| `src/main.js` | Shared game shell: camera feed, gun, sound, solo drone mode. |
| `src/weapons.js` | The guns: damage, fire rate, magazine, reload time and how each model is held. |
| `assets/guns/` | CC0 gun models and their credits. |
| `assets/sounds/` | CC0 recorded gunshots and reload sounds, with credits. |
| `src/tag.js` | Laser tag: lobby, host-side health and hits, targeting, on-screen player tags. |
| `src/vision.js` | Person detection (MediaPipe pose) and shirt-colour matching. |
| `src/orientation.js` | Landscape / portrait setting (native lock in the apps, a turn-your-phone hint on the web). |
| `src/net.js` | Rooms over WebRTC with PeerJS. |
| `src/style.css` | HUD and menu styles. |
| `capacitor.config.json` | App id and name for the native builds. |
| `ios/`, `android/` | Native app projects generated by Capacitor. |
