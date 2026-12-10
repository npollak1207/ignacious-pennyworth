// Tool answers in a live session. Most live models take "scheduling" on an answer (SILENT, WHEN_IDLE), but the
// extended-thinking one closes the session (1007) when it sees it, waits for every answer before it speaks
// again, and needs a thinking level at setup. Its answers go out plain, and a lone express is answered at once.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { isolate, load, QUIET_CONFIG } from './helpers/env.mjs';

const env = isolate('live-answers', { config: { ...QUIET_CONFIG, models: { live: 'gemini-3.8-live-extended-thinking' } } });
after(() => env.cleanup());

const { LiveSession } = await load('server/live.js');
const { config } = await load('server/config.js');

function fakeSession() {
  const sent = [];
  return { sent, sendToolResponse: (m) => sent.push(m) };
}

// A session object without a socket or a Gemini connection: only the answering code is exercised.
function bare(session) {
  const ls = Object.create(LiveSession.prototype);
  Object.assign(ls, { session, batch: { express: [], jobs: [] }, pendingExpress: [], audioThisTurn: false });
  return ls;
}

test('answers to a model that refuses scheduling go out without it', () => {
  const s = fakeSession();
  bare(s).answer(s, [{ id: 'a', name: 'recall', response: { ok: true } }, { id: 'b', name: 'express', response: { ok: true }, scheduling: 'SILENT' }]);
  assert.deepEqual(s.sent, [{ functionResponses: [{ id: 'a', name: 'recall', response: { ok: true } }, { id: 'b', name: 'express', response: { ok: true } }] }]);
});

test('a lone express is answered at once for such a model (it would stall waiting)', () => {
  const s = fakeSession();
  const ls = bare(s);
  ls.batch.express.push({ id: 'e1', name: 'express' });
  ls.closeBatch();
  assert.equal(ls.pendingExpress.length, 0);
  assert.deepEqual(s.sent, [{ functionResponses: [{ id: 'e1', name: 'express', response: { ok: true } }] }]);
});

test('other live models keep scheduling, and a lone express waits for the turn', () => {
  config().models.live = 'gemini-4-live';
  try {
    const s = fakeSession();
    const ls = bare(s);
    ls.answer(s, [{ id: 'b', name: 'express', response: { ok: true }, scheduling: 'SILENT' }]);
    assert.equal(s.sent[0].functionResponses[0].scheduling, 'SILENT');
    ls.batch.express.push({ id: 'e2', name: 'express' });
    ls.closeBatch();
    assert.equal(ls.pendingExpress.length, 1);
    assert.equal(s.sent.length, 1);
  } finally {
    config().models.live = 'gemini-3.8-live-extended-thinking';
  }
});
