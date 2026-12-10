// server/tester.js: the AI tester's action loop, with a scripted stand-in for the model and a fake phone.
import { isolate, load } from './helpers/env.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const env = isolate('tester');
after(() => env.cleanup());
const { runTester, pickGoals, parseDecision, findingsText, CAPS } = await load('server/tester.js');

const spec = {
  name: 'Book Nook',
  pitch: 'A cosy reading log',
  acceptance: ['She can add a book with a title', 'She can mark a book as read', 'tools.js returns a sentence', 'Text has enough contrast', 'She can see how many books she read this year'],
};

// A tiny fake app: a title field, an Add button, a list; the "Read" toggle can be broken on purpose.
function fakeApp({ readWorks = true, errorOnAdd = false } = {}) {
  const tabs = { closed: 0, opened: 0 };
  const open = async () => {
    tabs.opened++;
    const st = { books: [], field: '', errors: [] }; // every tab starts the app afresh
    const outline = () =>
      [`[1] input#title "Title" value="${st.field}"`, '[2] button#add "Add book"', ...st.books.map((b, i) => `[${3 + i}] button.toggle "${b.title}${b.read ? ' (read)' : ''}"`), `text: ${st.books.filter((b) => b.read).length} read this year`].join('\n');
    return {
      observe: async () => ({ outline: outline(), sig: outline() }),
      act: async (a) => {
        if (a.do === 'type' && a.ref === 1) {
          st.field = a.text;
          return { ok: true, changed: true };
        }
        if (a.do === 'tap' && a.ref === 2) {
          if (!st.field) return { ok: true, changed: false };
          st.books.push({ title: st.field, read: false });
          st.field = '';
          if (errorOnAdd) st.errors.push('TypeError: list.render is not a function');
          return { ok: true, changed: true };
        }
        if (a.do === 'tap' && a.ref >= 3 && st.books[a.ref - 3]) {
          if (!readWorks) return { ok: true, changed: false };
          st.books[a.ref - 3].read = !st.books[a.ref - 3].read;
          return { ok: true, changed: true };
        }
        return { ok: false, detail: `no control [${a.ref}]` };
      },
      errors: () => st.errors.splice(0),
      shot: async () => 'iVBORw0KGgo=',
      close: async () => void tabs.closed++,
    };
  };
  return { st: tabs, open };
}

// A scripted "model": reads the outline like a person would.
function scripted({ usd = 0.002 } = {}) {
  const seen = [];
  const decide = async ({ goal, view, history }) => {
    seen.push({ goal, outline: view.outline, steps: history.length });
    const o = view.outline;
    if (/add a book/i.test(goal)) {
      if (/button\.toggle "Night Garden/.test(o)) return { status: 'done', actions: [], note: 'the book is in the list', usd };
      return { status: 'working', actions: [{ do: 'type', ref: 1, text: 'Night Garden' }, { do: 'tap', ref: 2 }], usd };
    }
    if (/mark a book as read/i.test(goal)) {
      if (/\(read\)/.test(o)) return { status: 'done', actions: [], note: 'it says read', usd };
      if (!/button\.toggle/.test(o)) return { status: 'working', actions: [{ do: 'type', ref: 1, text: 'Pebble Bay' }, { do: 'tap', ref: 2 }], usd };
      if (history.some((h) => /nothing changed/.test(h.result))) return { status: 'broken', actions: [], note: 'tapping the book does nothing; it never shows as read', usd };
      return { status: 'working', actions: [{ do: 'tap', ref: 3 }], usd };
    }
    return { status: 'stuck', actions: [], note: 'I cannot see a count anywhere', confusing: 'There is no heading telling me what this screen is', usd };
  };
  return { decide, seen };
}

test('goals come from acceptance criteria about things she does, at most three', () => {
  const g = pickGoals(spec);
  assert.deepEqual(g, ['She can add a book with a title', 'She can mark a book as read', 'She can see how many books she read this year']);
  assert.equal(pickGoals({ acceptance: ['Looks calm'] }).length, 1, 'falls back to whatever there is');
  assert.equal(pickGoals({}).length, 0);
});

test('parseDecision keeps only known actions, at most three, and clips notes', () => {
  const d = parseDecision('{"status":"working","actions":[{"do":"tap","ref":"2"},{"do":"hack","ref":1},{"do":"type","ref":1,"text":"x"},{"do":"press","key":"Enter"},{"do":"scroll","dir":"sideways"}],"note":"n"}');
  assert.equal(d.status, 'working');
  assert.deepEqual(d.actions, [{ do: 'tap', ref: 2 }, { do: 'type', ref: 1, text: 'x' }, { do: 'press', key: 'Enter' }]);
  assert.equal(parseDecision('nonsense').status, 'working');
  assert.equal(parseDecision({ status: 'exploded' }).status, 'working');
});

test('a working app: every goal it can reach is done, each in its own tab, and the trail says what it did', async () => {
  const app = fakeApp();
  const { decide, seen } = scripted();
  const r = await runTester({ spec, open: app.open, decide, goals: spec.acceptance.slice(0, 2) });
  assert.deepEqual(r.goals.map((g) => [g.goal, g.ok, g.status]), [
    ['She can add a book with a title', true, 'done'],
    ['She can mark a book as read', true, 'done'],
  ]);
  assert.equal(app.st.opened, 2, 'one fresh tab per goal');
  assert.equal(app.st.closed, 2, 'every tab is closed');
  assert.deepEqual(r.findings, []);
  assert.match(r.goals[0].trail[0], /type "Night Garden" into input#title/);
  assert.ok(r.calls >= 4 && r.actions >= 4);
  assert.ok(r.usd > 0 && r.usd < CAPS.usd);
  assert.ok(seen.every((s) => !/Sam/.test(s.outline)), 'only the app outline goes to the model');
});

test('a control that does nothing becomes a high finding with evidence; a missing feature a medium one', async () => {
  const app = fakeApp({ readWorks: false });
  const { decide } = scripted();
  const r = await runTester({ spec, open: app.open, decide });
  const read = r.goals.find((g) => /read$/.test(g.goal));
  assert.equal(read.status, 'broken');
  const high = r.findings.filter((f) => f.severity === 'high');
  assert.equal(high.length, 1);
  assert.match(high[0].problem, /mark a book as read.*does nothing/);
  assert.match(high[0].evidence, /tap .*Pebble Bay.* -> nothing changed on the screen/);
  const stuck = r.findings.find((f) => /Could not see how/.test(f.problem));
  assert.equal(stuck.severity, 'medium');
  assert.ok(r.findings.some((f) => /^Confusing: There is no heading/.test(f.problem)));
  assert.match(findingsText(r), /\(high\) Trying to "She can mark a book as read"/);
  assert.equal(r.shots.length, 2, 'a screenshot of where it went wrong, for broken and stuck goals');
});

test('errors the page throws are findings, even when the goal is reached', async () => {
  const app = fakeApp({ errorOnAdd: true });
  const { decide } = scripted();
  const r = await runTester({ spec, open: app.open, decide, goals: ['She can add a book with a title'] });
  assert.equal(r.goals[0].ok, true);
  assert.equal(r.findings[0].severity, 'high');
  assert.match(r.findings[0].problem, /Errors after "tap button#add/);
});

test('caps: calls per goal, total cost and time stop the loop', async () => {
  const app = fakeApp();
  let calls = 0;
  const wander = async () => (calls++, { status: 'working', actions: [{ do: 'type', ref: 1, text: 'again' }], usd: 0.001 });
  const r = await runTester({ spec, open: app.open, decide: wander, goals: ['She can add a book with a title'] });
  assert.equal(r.goals[0].status, 'capped');
  assert.equal(r.goals[0].calls, CAPS.callsPerGoal);

  calls = 0;
  const pricey = async () => (calls++, { status: 'working', actions: [{ do: 'wait' }], usd: 0.05 });
  const r2 = await runTester({ spec, open: app.open, decide: pricey, caps: { usd: 0.06 } });
  assert.ok(r2.usd <= 0.06 + 0.05 * 3, 'stops once the budget is spent (goals in flight may finish their call)');
  assert.ok(r2.calls < 3 * CAPS.callsPerGoal);

  const slow = async () => {
    await new Promise((res) => setTimeout(res, 30));
    return { status: 'working', actions: [{ do: 'wait' }], usd: 0 };
  };
  const t0 = Date.now();
  const r3 = await runTester({ spec, open: app.open, decide: slow, caps: { ms: 50 }, goals: ['She can add a book with a title'] });
  assert.equal(r3.goals[0].status, 'capped');
  assert.ok(Date.now() - t0 < 1000);
});

test('an app that will not open is reported, not thrown', async () => {
  const r = await runTester({ spec, open: async () => Promise.reject(new Error('Chrome is not available')), decide: async () => assert.fail('no model call') , goals: ['She can add a book with a title'] });
  assert.equal(r.goals[0].status, 'failed');
  assert.match(r.goals[0].note, /Chrome is not available/);
});

test('in Chrome, the driver sets date, time and slider fields the way a picker would (no typed keystrokes)', async (t) => {
  const harness = await load('server/harness.js');
  if (!harness.chromePath?.()) return t.skip('Chrome is not installed here');
  const http = await import('node:http');
  const page = `<!doctype html><body>
    <input id="d" type="date"><input id="tm" type="time"><input id="r" type="range" min="0" max="10">
    <p id="out">nothing yet</p>
    <script>for (const e of document.querySelectorAll('input')) e.addEventListener('change', () => {
      document.getElementById('out').textContent = 'picked ' + [...document.querySelectorAll('input')].map((x) => x.value).join(' / ');
    });</script></body>`;
  const server = http.createServer((req, res) => res.end(page));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const drv = await harness.openDriver({ frameUrl: `http://127.0.0.1:${server.address().port}/` });
  try {
    const ref = (outline, id) => +new RegExp(`\\[(\\d+)\\] input#${id}`).exec(outline)[1];
    let v = await drv.observe();
    const year = new Date().getFullYear();
    assert.deepEqual(await drv.act({ do: 'type', ref: ref(v.outline, 'd'), text: 'March 14th' }), { ok: true, detail: `set to ${year}-03-14`, changed: true });
    v = await drv.observe();
    assert.equal((await drv.act({ do: 'type', ref: ref(v.outline, 'tm'), text: '7:30 pm' })).detail, 'set to 19:30');
    v = await drv.observe();
    assert.equal((await drv.act({ do: 'type', ref: ref(v.outline, 'r'), text: '42' })).detail, 'set to 10');
    v = await drv.observe();
    assert.match(v.outline, new RegExp(`picked ${year}-03-14 / 19:30 / 10`));
    assert.deepEqual(drv.errors(), []);
  } finally {
    await drv.close();
    await harness.closeBrowser();
    server.close();
  }
});
