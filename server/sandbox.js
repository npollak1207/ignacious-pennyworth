// Runs a skill's "ability" code (tools.js) inside QuickJS: a separate JavaScript engine compiled to
// WebAssembly. The code gets no network, no files, no timers and no access to this server: only the
// input, a small ctx object, and a time and memory limit. Whatever it returns goes back as JSON.
//
// Two doors lead outside, both answered by the server, never by the sandbox itself:
//   ctx.fetch(url)               a GET through the allowlisted proxy (server/netproxy.js)
//   ctx.call(skill, tool, input) another skill's ability, if this skill was allowed to use it
// The engine is synchronous, so these work by replay: the first run stops at the call, the server
// answers it, and the ability runs again from the start with the answer ready (at most a few times).
import { getQuickJS, newQuickJSWASMModule, shouldInterruptAfterDeadline } from 'quickjs-emscripten';

let qjs;
let broken = false;
async function engine() {
  // After an engine abort the shared module is unusable, so a fresh one is made from then on.
  return (qjs ||= await (broken ? newQuickJSWASMModule() : getQuickJS()));
}

// Frees a runtime. If QuickJS aborts while doing so (it can after a crash inside the engine), the whole
// module is thrown away instead of taking the caller down with it.
function release(vm, rt) {
  try {
    vm?.dispose();
    rt?.dispose();
  } catch {
    qjs = null;
    broken = true;
  }
}

// QuickJS checks its own stack against this limit. It must stay well below the real (WebAssembly and host)
// stack so that runaway recursion becomes a normal "stack overflow" error instead of an engine abort.
const STACK_BYTES = 256 * 1024;

const PRELUDE = `
const tools = {};
const console = { log() {}, warn() {}, error() {} };
`;

// Never rejects: every failure comes back as { ok: false, error }.
export async function runTool(toolsCode, name, input, ctx, { timeoutMs = 1500, memoryMb = 32, cache = null } = {}) {
  let rt, vm;
  try {
    const QJ = await engine();
    rt = QJ.newRuntime();
    rt.setMemoryLimit(memoryMb * 1024 * 1024);
    rt.setMaxStackSize(STACK_BYTES);
    rt.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + timeoutMs));
    vm = rt.newContext();
    const script = `${PRELUDE}
${toolsCode}
;(function () {
  const ctx = ${JSON.stringify(ctx)};
  const __cache = ${JSON.stringify(cache || {})};
  const __needs = [];
  const __ext = function (kind, args) {
    const key = kind + ' ' + JSON.stringify(args);
    if (Object.prototype.hasOwnProperty.call(__cache, key)) {
      const r = __cache[key];
      if (r && r.__error) throw new Error(r.__error);
      return JSON.parse(JSON.stringify(r));
    }
    __needs.push({ kind: kind, args: args, key: key });
    throw new Error('__BEAR_PAUSE__ waiting for ' + kind);
  };
  Object.defineProperty(ctx, 'fetch', { value: function (url, opts) { return __ext('fetch', [String(url), opts || {}]); }, enumerable: false });
  Object.defineProperty(ctx, 'call', { value: function (skill, tool, input) { return __ext('call', [String(skill), String(tool), input || {}]); }, enumerable: false });
  const fn = tools[${JSON.stringify(name)}];
  if (typeof fn !== 'function') throw new Error('No tool named ' + ${JSON.stringify(name)});
  let result;
  try {
    result = fn(${JSON.stringify(input ?? {})}, ctx);
  } catch (e) {
    if (__needs.length) return JSON.stringify({ needs: __needs });
    throw e;
  }
  if (__needs.length) return JSON.stringify({ needs: __needs });
  return JSON.stringify({ result: result === undefined ? null : result, storage: ctx.storage });
})()`;
    const r = vm.evalCode(script, 'tools.js');
    if (r.error) {
      const err = vm.dump(r.error);
      r.error.dispose();
      const msg = err && typeof err === 'object' ? `${err.name || 'Error'}: ${err.message}` : String(err);
      return { ok: false, error: msg === 'InternalError: interrupted' ? `Timed out after ${timeoutMs} ms` : msg.slice(0, 500) };
    }
    const out = vm.dump(r.value);
    r.value.dispose();
    const parsed = JSON.parse(out);
    if (parsed.needs) return { ok: false, needs: parsed.needs };
    const size = out.length;
    if (size > 200_000) return { ok: false, error: 'Result too large' };
    return { ok: true, result: parsed.result, storage: parsed.storage };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 500) };
  } finally {
    release(vm, rt);
  }
}

// Checks that tools.js defines every tool the manifest declares, without running any of them.
export async function listDefinedTools(toolsCode) {
  let rt, vm;
  try {
    const QJ = await engine();
    rt = QJ.newRuntime();
    rt.setMemoryLimit(16 * 1024 * 1024);
    rt.setMaxStackSize(STACK_BYTES);
    rt.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + 1000));
    vm = rt.newContext();
    const r = vm.evalCode(`${PRELUDE}\n${toolsCode}\n;JSON.stringify(Object.keys(tools).filter(k => typeof tools[k] === 'function'))`, 'tools.js');
    if (r.error) {
      const err = vm.dump(r.error);
      r.error.dispose();
      return { ok: false, error: typeof err === 'object' ? `${err.name}: ${err.message}` : String(err) };
    }
    const names = JSON.parse(vm.dump(r.value));
    r.value.dispose();
    return { ok: true, names };
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 500) };
  } finally {
    release(vm, rt);
  }
}

// Runs an ability that may call ctx.fetch / ctx.call. `resolve(kind, args)` answers each outside call
// (it may throw; the ability then sees an error at that call). Never rejects.
export async function runToolWithDoors(toolsCode, name, input, ctx, { resolve, maxCalls = 4, ...opts } = {}) {
  const cache = {};
  let calls = 0;
  for (let pass = 0; pass <= maxCalls + 1; pass++) {
    const r = await runTool(toolsCode, name, input, ctx, { ...opts, cache });
    if (!r.needs) return { ...r, calls };
    for (const n of r.needs) {
      if (Object.prototype.hasOwnProperty.call(cache, n.key)) continue;
      if (++calls > maxCalls) return { ok: false, error: `Too many outside calls in one go (the limit is ${maxCalls})`, calls };
      if (!resolve) {
        cache[n.key] = { __error: `${n.kind} is not available here` };
        continue;
      }
      try {
        const v = await resolve(n.kind, n.args);
        cache[n.key] = v === undefined ? null : v;
      } catch (e) {
        cache[n.key] = { __error: String(e?.message || e).slice(0, 300) };
      }
    }
  }
  return { ok: false, error: 'The ability kept asking for outside help', calls };
}
