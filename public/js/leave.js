// Leaving this device (signed out, or the session ran out; accounts.js): on a phone or computer that more than
// one person uses, nothing of one person's bear stays behind for the next. Their notifications stop coming here
// (the subscription is cancelled, so their bear can no longer reach this device), and what the app kept of them
// on it (the offline copy, his picture, their own settings) is cleared. How this device draws him stays.
const KEEP = new Set(['ig-graphics', 'brumm-fur', 'ig-sys-sounds']);

export async function leaveDevice() {
  try {
    for (const k of Object.keys(localStorage)) if (/^(ig-|brumm-)/.test(k) && !KEEP.has(k)) localStorage.removeItem(k);
    sessionStorage.clear();
  } catch {}
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const sub = await reg?.pushManager?.getSubscription();
    await sub?.unsubscribe();
  } catch {}
  try {
    await caches.delete('brumm-look');
  } catch {}
}
