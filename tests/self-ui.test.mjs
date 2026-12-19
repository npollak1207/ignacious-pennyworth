// Working on himself UI (public/js/self-ui.js): plan and job titles render cleanly capitalized.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SelfWork, formatPlanTitle } from '../public/js/self-ui.js';

test('auto-generated teaching myself and lowercase plan titles are capitalized cleanly', () => {
  assert.equal(formatPlanTitle('teaching myself: keep a shopping list'), 'Teaching myself: keep a shopping list');
  assert.equal(formatPlanTitle('  teaching myself: track plants  '), 'Teaching myself: track plants');
  assert.equal(formatPlanTitle('a tidier chat screen'), 'A tidier chat screen');
  assert.equal(formatPlanTitle('Keep a shopping list'), 'Keep a shopping list');
  assert.equal(formatPlanTitle(''), '');
  assert.equal(formatPlanTitle(null), '');
});

test('Working on himself cards and lists render capitalized teaching myself plan titles', () => {
  const sw = Object.create(SelfWork.prototype);
  sw.budget = 3;
  sw.jobs = [];
  const planHtml = sw.planCard({
    id: 'w1',
    goal: 'Keep a shopping list we can both add to',
    what: 'teaching myself: keep a shopping list',
    status: 'plan',
    plan: { state: 'waiting', why: 'Safer in steps.', steps: [{ title: 'Step 1', state: 'waiting' }] },
  });
  assert.match(planHtml, /<h3 class="self-goal">Teaching myself: keep a shopping list<\/h3>/);
  assert.doesNotMatch(planHtml, />teaching myself:/);

  const pastHtml = sw.pastRow({
    id: 'w2',
    goal: 'Keep a shopping list we can both add to',
    what: 'teaching myself: keep a shopping list',
    status: 'stopped',
    started: Date.now() - 60_000,
    ended: Date.now(),
    plan: { state: 'stopped', steps: [{ state: 'waiting' }] },
  });
  assert.match(pastHtml, /<b>Teaching myself: keep a shopping list<\/b>/);
  assert.doesNotMatch(pastHtml, />teaching myself:/);

  sw.again = [{ id: 'a1', what: 'teaching myself: keep a shopping list', at: Date.now() + 600_000, tries: 1 }];
  const againHtml = sw.againList();
  assert.match(againHtml, /<b>Teaching myself: keep a shopping list<\/b>/);
  assert.doesNotMatch(againHtml, />teaching myself:/);
});
