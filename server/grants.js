// What a skill may reach beyond itself, approved by her once and remembered across versions:
//   domains      internet hosts its abilities may read through the server's fetch proxy
//   uses         other skills' abilities it may call ("reading-log.suggest_next")
//   permissions  "memories": read gentle things he remembers (e.g. for a trivia game)
// A skill declares what it wants in its manifest; nothing is granted until she says yes.
import { dataPath, readJSON, writeJSON } from './util.js';

const FILE = dataPath('grants.json');
export const PERMISSIONS = ['memories'];

const load = () => readJSON(FILE, { skills: {} });
const empty = () => ({ domains: [], uses: [], permissions: [] });

export function normDomain(d) {
  return String(d || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[/:?#].*$/, '')
    .replace(/\.$/, '');
}
const useKey = (u) => (typeof u === 'string' ? u : `${u?.skill}.${u?.tool}`);

// What a manifest asks for, cleaned up.
export function requested(manifest) {
  const m = manifest || {};
  const domains = [...new Set((Array.isArray(m.domains) ? m.domains : []).map(normDomain).filter((d) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)))].slice(0, 6);
  const uses = [...new Set((Array.isArray(m.uses) ? m.uses : []).map(useKey).filter((k) => /^[a-z0-9-]+\.[a-zA-Z_][a-zA-Z0-9_]{0,40}$/.test(k)))].slice(0, 8);
  const permissions = [...new Set((Array.isArray(m.permissions) ? m.permissions : []).filter((p) => PERMISSIONS.includes(p)))];
  return { domains, uses, permissions };
}

export function grantsOf(sid) {
  return { ...empty(), ...(load().skills[sid] || {}) };
}

// What the manifest asks for that she has not allowed yet.
export function missing(sid, manifest) {
  const want = requested(manifest);
  const have = grantsOf(sid);
  return {
    domains: want.domains.filter((d) => !have.domains.includes(d)),
    uses: want.uses.filter((u) => !have.uses.includes(u)),
    permissions: want.permissions.filter((p) => !have.permissions.includes(p)),
  };
}

export function anyMissing(m) {
  return !!(m.domains.length || m.uses.length || m.permissions.length);
}

// She said yes: allow everything the manifest asks for (or only `only`, a subset).
export function grant(sid, manifest, only) {
  const want = only || requested(manifest);
  const d = load();
  const g = { ...empty(), ...(d.skills[sid] || {}) };
  g.domains = [...new Set([...g.domains, ...(want.domains || []).map(normDomain)])];
  g.uses = [...new Set([...g.uses, ...(want.uses || []).map(useKey)])];
  g.permissions = [...new Set([...g.permissions, ...(want.permissions || []).filter((p) => PERMISSIONS.includes(p))])];
  g.at = new Date().toISOString();
  d.skills[sid] = g;
  writeJSON(FILE, d);
  return g;
}

export function revoke(sid, what) {
  const d = load();
  const g = { ...empty(), ...(d.skills[sid] || {}) };
  if (!what) delete d.skills[sid];
  else {
    g.domains = g.domains.filter((x) => !(what.domains || []).includes(x));
    g.uses = g.uses.filter((x) => !(what.uses || []).includes(x));
    g.permissions = g.permissions.filter((x) => !(what.permissions || []).includes(x));
    d.skills[sid] = g;
  }
  writeJSON(FILE, d);
  return grantsOf(sid);
}

// A host is allowed when it is one of the allowed domains or a subdomain of one.
export function hostAllowed(host, allowed) {
  host = normDomain(host);
  if (!host) return false;
  return (allowed || []).some((d) => {
    d = normDomain(d);
    return d && (host === d || host.endsWith(`.${d}`));
  });
}

export function allowed(sid, kind, value) {
  const g = grantsOf(sid);
  if (kind === 'domain') return hostAllowed(value, g.domains);
  if (kind === 'use') return g.uses.includes(useKey(value));
  if (kind === 'permission') return g.permissions.includes(value);
  return false;
}

// Plain words for the consent prompt.
export function describeAccess(m, skillName = (id) => id) {
  const out = [];
  if (m.permissions.includes('memories')) out.push('read gentle things I remember about you (never private ones)');
  for (const d of m.domains) out.push(`look things up on ${d}`);
  for (const u of m.uses) {
    const [sid, tool] = u.split('.');
    out.push(`use ${skillName(sid)}'s "${tool.replace(/_/g, ' ')}"`);
  }
  return out;
}
