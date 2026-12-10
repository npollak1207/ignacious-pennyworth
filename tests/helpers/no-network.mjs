// Safety net for the test suite: any attempt to reach a host other than this computer fails at once,
// so a test can never call Gemini, a push service or anything else on the internet (and never spend money),
// even if a code path we did not expect tries to.
//
// Loaded two ways:
//   - imported by helpers/env.mjs in every unit-test process, before any server module;
//   - preloaded into the child server in integration tests (node --import <this file> server/index.js).
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { syncBuiltinESMExports } from 'node:module';

const LOOPBACK = new Set(['127.0.0.1', '::1', '[::1]', 'localhost', '::ffff:127.0.0.1']);
const blocked = (host) => new Error(`[tests] network access blocked: ${host || '(unknown host)'}`);

function isLoopback(host) {
  if (host === undefined || host === null || host === '') return true; // Node defaults to localhost
  return LOOPBACK.has(String(host).toLowerCase());
}

function hostFromUrl(u) {
  try {
    return new URL(String(u)).hostname;
  } catch {
    return null;
  }
}

function hostFromRequestArgs(args) {
  const [a, b] = args;
  if (typeof a === 'string' || a instanceof URL) return hostFromUrl(a);
  const opts = a && typeof a === 'object' ? a : b && typeof b === 'object' ? b : {};
  if (opts.socketPath) return 'localhost';
  if (opts.hostname) return opts.hostname;
  if (opts.host) return String(opts.host).replace(/:\d+$/, '');
  return '';
}

if (!globalThis.__brummNoNetwork) {
  globalThis.__brummNoNetwork = true;

  const realFetch = globalThis.fetch;
  globalThis.fetch = function guardedFetch(input, init) {
    const url = typeof input === 'string' || input instanceof URL ? String(input) : input?.url;
    const host = hostFromUrl(url);
    if (!isLoopback(host)) return Promise.reject(blocked(host));
    return realFetch(input, init);
  };

  for (const mod of [http, https]) {
    for (const fn of ['request', 'get']) {
      const real = mod[fn];
      mod[fn] = function guardedRequest(...args) {
        const host = hostFromRequestArgs(args);
        if (!isLoopback(host)) throw blocked(host);
        return real.apply(this, args);
      };
    }
  }

  for (const [mod, fns] of [
    [net, ['connect', 'createConnection']],
    [tls, ['connect']],
  ]) {
    for (const fn of fns) {
      const real = mod[fn];
      mod[fn] = function guardedConnect(...args) {
        const [a, b] = args;
        let host;
        if (a && typeof a === 'object') host = a.path ? 'localhost' : a.host;
        else if (typeof a === 'number' || /^\d+$/.test(String(a))) host = typeof b === 'string' ? b : '';
        else host = 'localhost'; // a unix socket path
        if (!isLoopback(host)) throw blocked(host);
        return real.apply(this, args);
      };
    }
  }

  if (typeof globalThis.WebSocket === 'function') {
    const RealWS = globalThis.WebSocket;
    globalThis.WebSocket = class GuardedWebSocket extends RealWS {
      constructor(url, ...rest) {
        const host = hostFromUrl(url);
        if (!isLoopback(host)) throw blocked(host);
        super(url, ...rest);
      }
    };
  }

  // Make `import { request } from 'node:https'` style imports see the guarded functions too.
  syncBuiltinESMExports();
}
