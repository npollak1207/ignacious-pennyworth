#!/usr/bin/env node
// Accounts from the computer he lives on (server/accounts.js). Everything here can also be done in his Settings
// by an owner, except making the very first invite code, which only this can do.
//   npm run accounts                         who has an account, and the open invite codes
//   npm run accounts -- invite               a code for a new account with a bear of its own (7 days)
//   npm run accounts -- invite --original    a code for a new account that gets the original bear
//   npm run accounts -- invite --owner       ...that is also an owner (the first account always is)
//   npm run accounts -- reset <email>        a code that sets a new password for that account (2 days)
//   npm run accounts -- remove <email>       removes the account (their bear is kept in people/.removed)
import fs from 'node:fs';
import path from 'node:path';
import { users, peopleView, makeInvite, removeUser, normEmail } from '../server/accounts.js';
import { PEOPLE, bearDir } from '../server/bears.js';

const [cmd = 'list', ...rest] = process.argv.slice(2);
const flag = (f) => rest.includes(f);
const day = (t) => new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
const byEmail = (e) => users().find((u) => u.email === normEmail(e));

if (cmd === 'list') {
  const v = peopleView();
  if (!v.users.length) console.log('No accounts yet. Make the first one with: npm run accounts -- invite');
  for (const u of v.users) console.log(`${u.role === 'owner' ? 'owner ' : 'member'}  ${u.email}  (${u.name}; ${u.bear === 'original' ? 'the original bear' : `own bear, port ${u.port}`}; last in ${u.lastLogin ? day(u.lastLogin) : 'never'})`);
  const open = v.invites.filter((i) => i.status === 'open');
  if (open.length) console.log(`\nOpen invite codes: ${open.length} (the codes themselves are never kept; cancel one in Settings)`);
} else if (cmd === 'invite') {
  const first = !users().length;
  const { code, invite } = makeInvite({ role: flag('--owner') || first ? 'owner' : 'member', bear: flag('--original') || first ? 'original' : 'own' });
  console.log(`Invite code: ${code}`);
  console.log(`For: ${invite.role === 'owner' ? 'an owner' : 'a member'} with ${invite.bear === 'original' ? 'the original bear' : 'a bear of their own'}. Works once, until ${day(invite.expires)}.`);
  console.log('Open his address, choose "I have an invite code", and enter it with a name, email and password.');
} else if (cmd === 'reset' || cmd === 'remove') {
  const u = byEmail(rest[0]);
  if (!u) {
    console.error('There is no account with that email.');
    process.exit(1);
  }
  if (cmd === 'reset') {
    const { code, invite } = makeInvite({ forUser: u.id, days: 2 });
    console.log(`New-password code for ${u.email}: ${code} (works once, until ${day(invite.expires)}).`);
    console.log('On the welcome page: "I have an invite code", with their email and a new password.');
  } else {
    try {
      removeUser(u.id);
    } catch (e) {
      console.error(e.message);
      process.exit(1);
    }
    if (fs.existsSync(bearDir(u.id))) {
      const to = path.join(PEOPLE, '.removed', `${u.id}-${new Date().toISOString().slice(0, 10)}-${Date.now().toString(36)}`);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.renameSync(bearDir(u.id), to);
    }
    console.log(`Removed ${u.email}. Their bear is kept in people/.removed; restart him (npm run server -- restart) to stop it now.`);
  }
} else {
  console.error('Usage: npm run accounts [-- invite [--original] [--owner] | reset <email> | remove <email>]');
  process.exit(1);
}
