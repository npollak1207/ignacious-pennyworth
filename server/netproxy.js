// The only way a skill reaches the internet: abilities call ctx.fetch(url), the sandbox pauses, and this
// proxy fetches it on the server, if and only if
//   - the host is a domain she approved for that skill (or, while testing a draft, one it declares),
//   - it is plain https on the normal port, a GET, with no credentials in the URL,
//   - the name resolves to a public address (never this Mac, the home network or the router),
//   - the skill is under its hourly limit,
// and only text comes back (JSON, plain text, XML/HTML), at most 300 KB, within 8 seconds.
// Skill screens (ui.html) never get network at all: their frame's CSP blocks it.
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import { hostAllowed, normDomain } from './grants.js';

const MAX_BYTES = 300_000;
const PER_HOUR = 60;
const hits = new Map(); // skill -> [timestamps]

export function isPrivateAddress(ip) {
  ip = String(ip || '').toLowerCase();
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT (and Tailscale)
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (net.isIPv6(ip)) {
    return ip === '::' || ip === '::1' || /^f[cd]/.test(ip) || /^fe[89ab]/.test(ip) || /^ff/.test(ip) || ip.startsWith('64:ff9b:') || ip.startsWith('2001:db8');
  }
  return true; // not an address at all: refuse
}

// dns.lookup that refuses private answers, used for the actual connection (so a name that resolves to the
// home network is refused even if it changes between checks).
export function safeLookup(base = dns.lookup) {
  return (hostname, options, cb) => {
    if (typeof options === 'function') {
      cb = options;
      options = {};
    }
    base(hostname, { ...options, all: true }, (err, list) => {
      if (err) return cb(err);
      const addrs = Array.isArray(list) ? list : [{ address: list, family: options?.family || 4 }];
      const bad = addrs.find((a) => isPrivateAddress(a.address));
      if (!addrs.length || bad) return cb(Object.assign(new Error(`${hostname} points to a private address`), { code: 'EPRIVATE' }));
      if (options?.all) return cb(null, addrs);
      cb(null, addrs[0].address, addrs[0].family);
    });
  };
}

// Checks a URL against the rules without touching the network. Returns { ok, url } or { ok: false, error }.
export function checkUrl(raw, allow) {
  let u;
  try {
    u = new URL(String(raw || ''));
  } catch {
    return { ok: false, error: 'Not a valid URL' };
  }
  if (u.protocol !== 'https:') return { ok: false, error: 'Only https addresses are allowed' };
  if (u.username || u.password) return { ok: false, error: 'No passwords in addresses' };
  if (u.port && u.port !== '443') return { ok: false, error: 'Only the normal https port is allowed' };
  const host = normDomain(u.hostname);
  if (net.isIP(host.replace(/^\[|\]$/g, '')) || /^\[/.test(u.hostname)) return { ok: false, error: 'Addresses must be names, not numbers' };
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.ts.net')) return { ok: false, error: 'Local addresses are not allowed' };
  if (!hostAllowed(host, allow)) return { ok: false, error: `${host} is not on this skill's approved list`, needs: host };
  return { ok: true, url: u };
}

function rateOk(key) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < 3600_000);
  if (list.length >= PER_HOUR) {
    hits.set(key, list);
    return false;
  }
  list.push(now);
  hits.set(key, list);
  return true;
}

function getOnce(u, { timeoutMs, lookup }) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        protocol: 'https:',
        hostname: u.hostname,
        port: 443,
        path: `${u.pathname}${u.search}`,
        method: 'GET',
        lookup,
        headers: { 'user-agent': 'BearSkill/1.0 (+personal companion app)', accept: 'application/json, text/plain;q=0.9, text/*;q=0.8, */*;q=0.1', 'accept-encoding': 'identity' },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        let size = 0;
        res.on('data', (c) => {
          size += c.length;
          if (size > MAX_BYTES) {
            req.destroy(new Error(`The answer was larger than ${MAX_BYTES / 1000} KB`));
            return;
          }
          chunks.push(c);
        });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error('The site took too long to answer')));
    req.on('error', reject);
    req.end();
  });
}

// Fetches one URL for a skill. Never throws. `allow` is the list of domains allowed for this call.
export async function proxyFetch(raw, { allow = [], skill = '?', timeoutMs = 8000, lookup = safeLookup() } = {}) {
  let check = checkUrl(raw, allow);
  if (!check.ok) return { ok: false, error: check.error, ...(check.needs ? { needsDomain: check.needs } : {}) };
  if (!rateOk(skill)) return { ok: false, error: `This skill has reached its limit of ${PER_HOUR} internet requests an hour` };
  let u = check.url;
  try {
    for (let hop = 0; hop < 4; hop++) {
      const r = await getOnce(u, { timeoutMs, lookup });
      if (r.status >= 300 && r.status < 400 && r.headers.location) {
        check = checkUrl(new URL(r.headers.location, u).href, allow);
        if (!check.ok) return { ok: false, error: `Redirected somewhere not allowed: ${check.error}` };
        u = check.url;
        continue;
      }
      const type = String(r.headers['content-type'] || '');
      if (type && !/json|text|xml|javascript|csv/i.test(type)) return { ok: false, status: r.status, error: `Only text can be read, not ${type.split(';')[0]}` };
      const text = r.body.toString('utf8');
      let json;
      if (/json/i.test(type) || /^\s*[[{]/.test(text)) {
        try {
          json = JSON.parse(text);
        } catch {}
      }
      return { ok: r.status >= 200 && r.status < 300, status: r.status, url: u.href, type: type.split(';')[0], text: json === undefined ? text.slice(0, 100_000) : undefined, json };
    }
    return { ok: false, error: 'Too many redirects' };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 200) };
  }
}

export const _test = { hits };
