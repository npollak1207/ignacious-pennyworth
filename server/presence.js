// Where he is: on whichever of her screens she used last. Each open app says which device it is (a made-up id
// kept on that device, and phone / tablet / computer / Mac) when it is opened, comes back into view, or she
// does something in it. When she picks up a different screen while the one he was on was in use a little while
// ago, he "hops" over: the old screen shows him beaming out (if it is still open), the new one beaming in, and
// his hello knows he just came over from the other one.
const HOP_WITHIN = 15 * 60_000; // the other screen was in use this recently: it is a hop, not just opening the app
const FORGET = 7 * 86400_000;
const KINDS = new Set(['phone', 'tablet', 'computer', 'Mac']);

const devices = new Map(); // id -> { kind, activeAt, visible }
let here = null;
let hooks = { broadcast: () => {} };

export function initPresence({ broadcast } = {}) {
  if (broadcast) hooks.broadcast = broadcast;
}

const cleanId = (s) => String(s || '').replace(/[^a-z0-9-]/gi, '').slice(0, 40);

// She is using this device now (opened it, came back to it, or did something in it).
// Returns { hop: { fromKind, ago } } when he just came over from another screen.
export function presence({ device, kind, visible = true, active = true } = {}, now = Date.now()) {
  const id = cleanId(device);
  if (!id) return { ok: false };
  for (const [k, d] of devices) if (now - d.activeAt > FORGET) devices.delete(k);
  const d = devices.get(id) || { kind: 'computer', activeAt: 0, visible: false };
  if (KINDS.has(kind)) d.kind = kind;
  d.visible = !!visible;
  devices.set(id, d);
  if (!active || !visible) return { ok: true, here: here === id };
  d.activeAt = now;
  if (here === id) return { ok: true, here: true };
  const from = here && devices.get(here);
  const was = here;
  here = id;
  if (from && from.kind && now - from.activeAt < HOP_WITHIN) {
    const hop = { from: was, fromKind: from.kind, to: id, toKind: d.kind, ago: now - from.activeAt };
    hooks.broadcast('hop', hop);
    return { ok: true, here: true, hop: { fromKind: from.kind, ago: hop.ago } };
  }
  return { ok: true, here: true };
}

// When she last used any of her screens with him (ms), or 0.
export function lastActiveAt() {
  let at = 0;
  for (const d of devices.values()) at = Math.max(at, d.activeAt || 0);
  return at;
}

// For the System panel: her screens he has been on this week, and which one he is on.
export function devicesList(now = Date.now()) {
  return [...devices.entries()]
    .filter(([, d]) => now - d.activeAt < FORGET)
    .map(([k, d]) => ({ kind: d.kind, here: k === here, activeAgo: now - d.activeAt }))
    .sort((a, b) => a.activeAgo - b.activeAgo);
}

export function _resetPresence() {
  devices.clear();
  here = null;
}
