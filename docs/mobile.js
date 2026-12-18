/** Optional device feedback: no permission prompt and no dependency on a mobile API. */
export function vibrate(preferences, action, device = globalThis.navigator) {
  if (!preferences.vibration || !['cw', 'ccw', 'drop'].includes(action)) return false;
  try { return typeof device?.vibrate === 'function' && device.vibrate(action === 'drop' ? 25 : 10); }
  catch { return false; }
}

/** Register only on secure origins. A failed install must never prevent play. */
export async function registerOffline(notify, serviceWorker = globalThis.navigator?.serviceWorker) {
  // A native wrapper already bundles dist; do not keep an older web cache after an APK update.
  if (globalThis.Capacitor?.isNativePlatform?.() || !serviceWorker || !globalThis.isSecureContext) return null;
  try {
    const registration = await serviceWorker.register('./sw.js');
    const ready = await serviceWorker.ready;
    if (ready.active) notify('Offline play ready. Your game stays on this device.');
    // Updates wait until all game windows close; never reload a running game.
    return registration;
  } catch { notify('Offline setup unavailable. Online play still works.'); return null; }
}
