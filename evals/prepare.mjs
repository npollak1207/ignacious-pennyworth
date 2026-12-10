// Gets his mind ready on the fixture before an eval run (BEAR_DATA_DIR must already point at the fixture):
// last night's reflection, as the nightly routine would run it (his life map distilled from memories, diary,
// chats, calendar and taste; recurring needs; intentions for today), and optionally a notebook of
// talking notes (from `talk-eval.mjs --learn`, his self-reviews of earlier conversations).
export async function prepareMind({ talkbook = null, lifemap = true, reflect = true } = {}) {
  const out = {};
  if (reflect) {
    const { reflectNightly } = await import('../server/reflect.js');
    const r = await reflectNightly({ now: Date.now() });
    out.reflection = r?.reflection || null;
    out.intentions = (r?.items || []).map((x) => `${x.kind}: ${x.text}`);
  } else if (lifemap) {
    const { updateLifemap } = await import('../server/lifemap.js');
    await updateLifemap({ nightly: true });
  }
  if (lifemap || reflect) {
    const { lifemap: map, SECTIONS } = await import('../server/lifemap.js');
    const m = map();
    out.lifemap = Object.fromEntries(Object.keys(SECTIONS).map((s) => [s, m[s].length]));
  }
  if (talkbook?.notes?.length) {
    const { addNote, talkNotes } = await import('../server/talkbook.js');
    for (const n of talkbook.notes) addNote(typeof n === 'string' ? n : n.text, { source: 'review' });
    out.talkbook = talkNotes().map((n) => n.text);
  }
  return out;
}
