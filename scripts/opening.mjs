#!/usr/bin/env node
// Opening night (server/opening.js): the little show the first time she opens the app.
//   node scripts/opening.mjs status            what is there, whether it is due, whether the photo is framed
//   node scripts/opening.mjs arm [--from YYYY-MM-DD] [--without-voice]
//                                              it plays by itself once on each device (from that day on), as
//                                              soon as his lines are recorded (--without-voice: with surtitles
//                                              only, if they are not)
//   node scripts/opening.mjs disarm            it no longer plays by itself (?opening still shows it)
//   node scripts/opening.mjs unframe           takes the photo off his shelf again (the next showing puts it back)
//   node scripts/opening.mjs voice [--again]   records his lines now (he also does it by himself once Google
//                                              can speak); --again records every line afresh
//   node scripts/opening.mjs lines             the lines as he will say them
// The music: node scripts/opening-score.mjs. Everything lives in data/opening/ (never in the repo).
import fs from 'node:fs';
import { dataPath } from '../server/util.js';
import { openingBrief, openingShow, state, arm, disarm, unframe, lines, bakeVoice, ready, voiced, SLOTS } from '../server/opening.js';

const [cmd = 'status', ...rest] = process.argv.slice(2);
const flag = (f) => rest.includes(f);
const value = (f) => (rest.includes(f) ? rest[rest.indexOf(f) + 1] : null);

try {
  if (cmd === 'status') {
    if (!fs.existsSync(dataPath('opening'))) {
      console.log('No data/opening/ here: no show.');
      process.exit(0);
    }
    const show = openingShow();
    const s = state();
    console.log(`photos: ${show ? show.photos.length : 0} of ${SLOTS.length}${ready() ? '' : ' (not ready: every slot needs memories.json and its .webp)'}`);
    console.log(`music: ${show?.score ? 'yes' : 'none yet (node scripts/opening-score.mjs)'}`);
    console.log(`film: ${show?.film ? `yes, after ${show.film.after}` : 'none (memories/film.mp4 and "film" in memories.json)'}`);
    const sg = show?.song;
    const when = sg ? (sg.land != null ? `${sg.land} s into it arrives as the photo lands` : `from ${sg.from} s into it`) + (sg.end != null ? `, finishing at ${sg.end} s` : '') : '';
    console.log(`your song: ${sg ? `yes, from the lantern to the end (${when})` : 'none (song.m4a, .mp3 or .wav; "song": { "land" or "from", "end" } in memories.json)'}`);
    console.log(`your message: ${show?.message ? `yes, over the last card${show.message.text ? ', with surtitles' : ''}` : 'none (message.m4a, .mp3 or .wav in data/opening/: a few words in your own voice, over the last card)'}`);
    console.log(`curtain call card: ${show?.card ? `"${show.card}"` : 'the default ("Made for you, with love"; "card" in memories.json)'}`);
    console.log(`programme credit: ${show?.maker ? `"Produced by ${show.maker}, with love"` : '"Produced with love" ("maker" in memories.json)'}`);
    const rec = show ? show.lines.filter((l) => l.url).length : 0;
    console.log(`his lines recorded: ${rec} of ${show ? show.lines.length : 0}${rec < (show?.lines.length || 0) ? ' (until then the show has surtitles only)' : ''}`);
    console.log(`good morning / good afternoon: ${show ? show.greetings.length : 0} of 2 recorded (by her clock; "Good evening" otherwise)`);
    const waits = s.armed && !s.withoutVoice && !voiced() ? ', once his lines are recorded' : '';
    console.log(`plays by itself: ${s.armed ? `yes${s.from ? `, from ${s.from}` : ''}${waits}` : 'no'}${openingBrief()?.due ? ' (due now)' : ''}`);
    console.log(`photo on his shelf: ${s.framedAt ? `since ${s.framedAt}` : 'not yet'}`);
  } else if (cmd === 'arm') {
    const s = arm({ from: value('--from'), withoutVoice: flag('--without-voice') });
    const waits = !s.withoutVoice && !voiced() ? ', as soon as his lines are recorded' : '';
    console.log(`It will play by itself once on each device${s.from ? ` from ${s.from}` : ''}${waits}.`);
  } else if (cmd === 'disarm') {
    disarm();
    console.log('It no longer plays by itself.');
  } else if (cmd === 'unframe') {
    unframe();
    console.log('The photo is off his shelf until the show puts it back.');
  } else if (cmd === 'lines') {
    for (const l of lines()) console.log(`${l.id.padEnd(8)} (${l.tone}) ${l.text}`);
  } else if (cmd === 'voice') {
    const { speak } = await import('../server/gemini.js');
    const r = await bakeVoice({ speak, force: flag('--again'), onLine: (l, x) => console.log(`recorded ${l.id} (${x.seconds} s)`) });
    console.log(r.done ? `Recorded ${r.done} line(s).` : 'Every line was already recorded.');
  } else {
    console.log('Usage: node scripts/opening.mjs status | arm [--from YYYY-MM-DD] [--without-voice] | disarm | unframe | voice [--again] | lines');
    process.exit(1);
  }
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
process.exit(0);
