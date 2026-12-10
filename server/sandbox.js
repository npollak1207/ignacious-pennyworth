// Runs a skill's "ability" code (tools.js) inside QuickJS: a separate JavaScript engine compiled to
// WebAssembly. The code gets no network, no files, no timers and no access to this server: only the
// input, a small ctx object, and a time and memory limit. Whatever it returns goes back as JSON.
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
export async function runTool(toolsCode, name, input, ctx, { timeoutMs = 1500, memoryMb = 32 } = {}) {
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
  const fn = tools[${JSON.stringify(name)}];
  if (typeof fn !== 'function') throw new Error('No tool named ' + ${JSON.stringify(name)});
  const result = fn(${JSON.stringify(input ?? {})}, ctx);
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
