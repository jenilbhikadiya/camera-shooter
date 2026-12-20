// Screen orientation setting. The iOS and Android apps start in landscape and
// can be switched to portrait in Settings; the web page follows the phone
// unless the player picks one (browsers can only lock in some cases, so the
// page shows a "turn your phone" hint instead when it can't).

const KEY = 'camshooter.orientation';
export const isNative = () => !!window.Capacitor?.isNativePlatform?.();

export const CHOICES = () => [
  { id: 'landscape', label: 'Landscape' },
  { id: 'portrait', label: 'Portrait' },
  ...(isNative() ? [] : [{ id: 'auto', label: 'Follow my phone' }]),
];

export function getOrientation() {
  let v = null;
  try { v = localStorage.getItem(KEY); } catch { /* storage blocked */ }
  if (!CHOICES().some((c) => c.id === v)) v = isNative() ? 'landscape' : 'auto';
  return v;
}

let current = 'auto';
export async function setOrientation(pref) {
  current = pref;
  try { localStorage.setItem(KEY, pref); } catch { /* storage blocked */ }
  updateHint();
  if (isNative()) {
    try {
      const { ScreenOrientation } = await import('@capacitor/screen-orientation');
      if (pref === 'auto') await ScreenOrientation.unlock();
      else await ScreenOrientation.lock({ orientation: pref });
    } catch (e) { console.warn('Could not lock orientation:', e); }
  } else {
    try {
      if (pref === 'auto') screen.orientation?.unlock?.();
      else await screen.orientation?.lock?.(pref);
    } catch { /* most browsers only lock in fullscreen: the hint covers it */ }
  }
  updateHint();
}

function updateHint() {
  const el = document.getElementById('rotate');
  if (!el) return;
  const portraitNow = innerHeight > innerWidth;
  const wrong = (current === 'landscape' && portraitNow) || (current === 'portrait' && !portraitNow);
  el.hidden = !wrong;
  el.querySelector('b').textContent = current === 'landscape' ? 'Turn your phone sideways' : 'Turn your phone upright';
  el.querySelector('button').textContent = current === 'landscape' ? 'Play in portrait instead' : 'Play in landscape instead';
}
document.addEventListener('click', (e) => {
  if (e.target.id !== 'rotateSwitch') return;
  setOrientation(current === 'landscape' ? 'portrait' : 'landscape');
  document.dispatchEvent(new Event('orientationpref'));
});
addEventListener('resize', updateHint);
