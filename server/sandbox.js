// Runs a skill's "ability" code (tools.js) inside QuickJS: a separate JavaScript engine compiled to
// WebAssembly. The code gets no network, no files, no timers and no access to this server: only the
// input, a small ctx object, and a time and memory limit. Whatever it returns goes back as JSON.
import { getQuickJS, shouldInterruptAfterDeadline } from 'quickjs-emscripten';

let qjs;
async function engine() {
  return (qjs ||= await getQuickJS());
}

const PRELUDE = `
const tools = {};
const console = { log() {}, warn() {}, error() {} };
`;

export async function runTool(toolsCode, name, input, ctx, { timeoutMs = 1500, memoryMb = 32 } = {}) {
  const QJ = await engine();
  const rt = QJ.newRuntime();
  rt.setMemoryLimit(memoryMb * 1024 * 1024);
  rt.setMaxStackSize(1024 * 1024);
  rt.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + timeoutMs));
  const vm = rt.newContext();
  try {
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
      const msg = typeof err === 'object' ? `${err.name || 'Error'}: ${err.message}` : String(err);
      return { ok: false, error: msg === 'InternalError: interrupted' ? `Timed out after ${timeoutMs} ms` : msg };
    }
    const out = vm.dump(r.value);
    r.value.dispose();
    const parsed = JSON.parse(out);
    const size = out.length;
    if (size > 200_000) return { ok: false, error: 'Result too large' };
    return { ok: true, result: parsed.result, storage: parsed.storage };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  } finally {
    vm.dispose();
    rt.dispose();
  }
}

// Checks that tools.js defines every tool the manifest declares, without running any of them.
export async function listDefinedTools(toolsCode) {
  const QJ = await engine();
  const rt = QJ.newRuntime();
  rt.setMemoryLimit(16 * 1024 * 1024);
  rt.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + 1000));
  const vm = rt.newContext();
  try {
    const r = vm.evalCode(`${PRELUDE}\n${toolsCode}\n;JSON.stringify(Object.keys(tools).filter(k => typeof tools[k] === 'function'))`, 'tools.js');
    if (r.error) {
      const err = vm.dump(r.error);
      r.error.dispose();
      return { ok: false, error: typeof err === 'object' ? `${err.name}: ${err.message}` : String(err) };
    }
    const names = JSON.parse(vm.dump(r.value));
    r.value.dispose();
    return { ok: true, names };
  } finally {
    vm.dispose();
    rt.dispose();
  }
}
