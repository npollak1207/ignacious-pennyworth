// Two second opinions for the workshop, both from the fast model:
//   selfReview  reads the code against the spec before the tests come back (runs alongside them) and
//               lists definite bugs: crashes, broken flows, missing features, data the app and its
//               abilities disagree on
//   critique    looks at the phone and desktop screenshots like a picky designer (layout, contrast,
//               overflow, empty states, accessibility, taste) and also writes what he says when it is ready
import { config } from './config.js';
import { clip, noEmoji } from './util.js';
import { generate, models, parseJSONLoose } from './workshop-ai.js';
import { specText } from './spec.js';
import { tasteNotes } from './taste.js';

const SEV = ['high', 'medium', 'low'];

export function parseFindings(raw, key = 'bugs') {
  const j = (typeof raw === 'string' ? parseJSONLoose(raw) : raw) || {};
  const list = Array.isArray(j[key]) ? j[key] : Array.isArray(j) ? j : [];
  return list
    .filter((x) => x && typeof x.problem === 'string' && x.problem.trim())
    .slice(0, 10)
    .map((x) => ({ severity: SEV.includes(x.severity) ? x.severity : 'medium', file: clip(String(x.file || ''), 30), problem: clip(x.problem.trim(), 300), fix: clip(String(x.fix || ''), 300) }));
}

function filesText(files) {
  return Object.entries(files)
    .filter(([f]) => f !== 'manifest.json' || true)
    .map(([f, c]) => `<<<file:${f}>>>\n${c}\n<<<end>>>`)
    .join('\n');
}

export async function selfReview({ spec, files, onWait }) {
  const prompt = `You review a small web app ("skill") before it is tested. It runs in a locked iframe through window.bear (storage is async; bear.db(name) keeps an array in storage "db:name"); abilities in tools.js run synchronously in QuickJS with ctx.storage being the same data.
# Spec
${specText(spec)}
# Files
${filesText(files)}

Trace the main flows through the code: opening with nothing saved, the main action, a reload. Common causes: a missing await on bear.storage / bear.db, a listener attached inside render() (so it fires twice), an id looked up that the markup does not have, state read before it is loaded, an off-by-one in a loop or a board, a day key from toISOString (UTC).
List only DEFINITE bugs that a user or a test would hit: an exception, a flow from the spec that cannot work, a missing screen or feature the spec requires, a test in manifest.json that cannot pass against this code, the app and tools.js disagreeing about saved data, a control under the top-right 64x120 corner. No style opinions, no maybes, no "consider". Most good code has none; an empty list is a fine answer.
Answer with JSON only: {"bugs": [{"severity": "high|medium", "file": "ui.html", "problem": "what breaks and where", "fix": "the concrete change"}]}`;
  const r = await generate({ model: models().fast, prompt, thinking: 'LOW', maxOutputTokens: 4000, json: true, kind: 'build', onWait });
  return { bugs: parseFindings(r.text, 'bugs'), usd: r.usd, ms: r.ms, model: models().fast, promptTokens: r.promptTokens, outTokens: r.outTokens, cached: r.cached };
}

export async function critique({ spec, files, report, onWait }) {
  const c = config();
  const first = c.bearName.trim().split(/\s+/)[0];
  const parts = [];
  const shots = [];
  if (report.shots?.start) shots.push(['Phone (412x915), right after opening', report.shots.start]);
  if (report.shots?.end && report.shots.end !== report.shots.start) shots.push(['Phone, at the end of the last test', report.shots.end]);
  if (report.shots?.desktop) shots.push(['Desktop window (1280x800)', report.shots.desktop]);
  for (const [label, data] of shots) {
    parts.push({ text: `Screenshot: ${label}` });
    parts.push({ inlineData: { mimeType: 'image/png', data } });
  }
  const taste = tasteNotes();
  const audit = report.audit ? `Automatic checks: ${JSON.stringify(report.audit)}; layout ${JSON.stringify(report.layout || {})}; warnings: ${(report.warnings || []).join(' | ') || 'none'}` : '';
  parts.push({
    text: `You are a picky product designer reviewing an app ${first} (a teddy-bear companion) built for ${c.herName}. The house style: refined and grown-up, linen and paper backgrounds, espresso ink, brass and forest-green accents, serif headings, line icons, generous spacing; never childish, never emoji. The top-right 64x120 px belongs to the host's close and talk buttons.
# Spec
${specText(spec)}
${taste.length ? `Her taste:\n${taste.map((n) => `- ${n.text}`).join('\n')}\n` : ''}${audit}
# ui.html (for reference)
${clip(files['ui.html'] || '(none)', 18000)}

Judge the screenshots: layout and alignment, anything cut off or overflowing, contrast and legibility, tap target sizes, the empty state, whether it looks finished and lovely, whether it meets the spec's acceptance criteria, desktop layout, accessibility. Only list issues worth a change; "high" means it looks broken or unusable, "medium" means clearly below the bar, "low" is a nicety. If it is good, say ship.
Also write what ${first} says to her when he hands it over: one or two warm sentences in his gently British voice (British spelling), true to what you see, no emoji; and one short sentence on how to use it.
Answer with JSON only: {"verdict": "ship|polish", "score": 1-10, "issues": [{"severity": "high|medium|low", "problem": "...", "fix": "a concrete CSS/HTML change"}], "say": "...", "howTo": "..."}`,
  });
  const r = await generate({ model: models().fast, parts, thinking: 'LOW', maxOutputTokens: 4000, json: true, kind: 'build', onWait });
  const j = parseJSONLoose(r.text) || {};
  return {
    verdict: j.verdict === 'polish' ? 'polish' : 'ship',
    score: Math.max(1, Math.min(10, Math.round(+j.score || 7))),
    issues: parseFindings(j, 'issues'),
    say: clip(noEmoji(String(j.say || '')), 400),
    howTo: clip(noEmoji(String(j.howTo || '')), 240),
    usd: r.usd,
    ms: r.ms,
    model: models().fast,
    promptTokens: r.promptTokens,
    outTokens: r.outTokens,
    cached: r.cached,
  };
}
