#!/usr/bin/env node
// Codes: what each person types on his page to come in, and whose bear it opens (server/codes.js).
//   npm run code -- <name> [--she | --he | --they] [--original] [--use "CODE OR WORDS"]
//        a new code for that person (made if new: their own bear, with their own chats, memories and settings).
//        A new code signs out every device that used the old one. --original: theirs is the original bear (the
//        one who works on his own code; there is one). --use: this code instead of a new one (12 or more letters
//        or digits; case, spaces, dashes and accents do not matter when it is typed).
//   npm run code -- <name> --demo     the public demo: its code is always "demo", and each sign-in with it starts a
//                                      fresh demo and signs out whoever was in (small daily budget, some things off)
//   npm run code -- list               who has a code (the codes themselves are not kept, only fingerprints)
//   npm run code -- remove <name>      their code stops working (their bear's folder is kept in people/)
// Restart him afterwards: `npm run server -- restart` on a server, `npm run autostart -- restart` on a Mac.
import { setCode, removePerson, people } from '../server/codes.js';

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const valueOf = (f) => (args.includes(f) ? args[args.indexOf(f) + 1] : null);
const words = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--use');
const restart = 'Now restart him: npm run server -- restart (a server), or npm run autostart -- restart (a Mac).';

try {
  if (!words.length) {
    console.log('Usage: npm run code -- <name> [--she | --he | --they] [--original] [--demo] [--use CODE]');
    console.log('       npm run code -- list');
    console.log('       npm run code -- remove <name>');
    process.exit(1);
  }
  if (words[0] === 'list' && words.length === 1) {
    const list = people();
    if (!list.length) console.log('No codes yet: the passphrase is the way in.');
    for (const p of list) console.log(`${p.name}  (${p.role === 'original' ? 'the original bear' : p.role === 'demo' ? 'the public demo' : 'a bear of their own'}; ${p.pronoun})`);
    process.exit(0);
  }
  if (words[0] === 'remove') {
    const p = removePerson(words.slice(1).join(' '));
    console.log(p ? `${p.name}'s code no longer works. Their bear's folder stays in people/ (${p.id}).\n${restart}` : 'There is nobody with that name.');
    process.exit(p ? 0 : 1);
  }
  const name = words.join(' ');
  const role = flag('--demo') ? 'demo' : flag('--original') ? 'original' : null;
  const pronoun = flag('--he') ? 'he' : flag('--they') ? 'they' : flag('--she') ? 'she' : null;
  const { person, code } = setCode(name, { code: valueOf('--use'), role, pronoun });
  console.log(`${person.role === 'demo' ? 'The demo' : person.name}'s code: ${code}`);
  console.log(
    person.role === 'original'
      ? 'It opens the original bear (the one who works on his own code; what he improves reaches everyone).'
      : person.role === 'demo'
        ? 'It opens the public demo: fresh for every sign-in (whoever was in before is signed out), a small daily budget, and some things switched off.'
        : `It opens ${person.name}'s own bear, with ${person.pronoun === 'he' ? 'his' : person.pronoun === 'they' ? 'their' : 'her'} own chats, memories and settings.`,
  );
  console.log('Lower case and without the dashes is fine too. Each phone or computer stays in for a year.');
  console.log(restart);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
