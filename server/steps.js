// What he is doing, as a line on her screen while he does it ("Checking your calendar…" then a tick, "3 events"):
// the visible side of his thinking. Every tool call he makes (typed or out loud) passes through brain.js
// executeTool, which sends a step when it starts and when it ends. Things that show themselves already (his face,
// a memory being saved: that has its own little chip) send no step.
import { clip } from './util.js';

const q = (s, n = 40) => clip(String(s || '').replace(/\s+/g, ' ').trim(), n);

const LABELS = {
  add_to_calendar: (a) => `Adding “${q(a.title, 32)}” to your calendar`,
  calendar: (a) => (a.search ? `Searching your calendar for “${q(a.search, 30)}”` : 'Checking your calendar'),
  recall: (a) => (a.query ? `Searching my memory: “${q(a.query, 34)}”` : 'Searching my memory'),
  forget: () => 'Forgetting that',
  compose_message: (a) => (a.to ? `Writing a message to ${q(a.to, 24)}` : 'Writing your message'),
  find_places: (a) => (a.query ? `Looking for ${q(a.query, 34)} nearby` : 'Looking nearby'),
  timer: () => 'Setting a timer',
  play_sound: () => 'Starting a sound',
  translator: () => 'Getting the interpreter ready',
  read_link: () => 'Reading the page',
  show_link: () => 'Opening the link',
  research: (a) => `Researching: ${q(a.question || a.topic, 40)}`,
  watch_video: () => 'Watching the video',
  make_song: () => 'Writing a song',
  make_video: () => 'Making a video',
  draw_picture: () => 'Drawing a picture',
  make_document: (a) => (a.title ? `Writing “${q(a.title, 32)}”` : 'Writing the document'),
  show_code: () => 'Writing some code',
  show_graphic: () => 'Drawing a graphic',
  run_code: () => 'Running the code',
  show_list: (a) => (a.name ? `Opening your ${q(a.name, 28)} list` : 'Opening your list'),
  update_list: (a) => (a.name ? `Updating your ${q(a.name, 28)} list` : 'Updating your list'),
  schedule_moment: () => 'Making a note to remind you',
  cancel_moment: () => 'Cancelling that reminder',
  build_skill: () => 'Starting work in my workshop',
  tweak_skill: () => 'Changing the app',
  change_skill: () => 'Changing the app',
  open_skill: () => 'Opening the app',
  approve_skill: () => 'Finishing the app',
  check_email: () => 'Checking your email',
  read_email: () => 'Reading the email',
  design_outfit: () => 'Designing an outfit',
  wear_outfit: () => 'Changing my outfit',
  improve_myself: () => 'Planning an improvement to myself',
  lights: (a) => (a.action === 'off' ? 'Turning the lights off' : a.action === 'dim' ? 'Dimming the lights' : 'Adjusting the lights'),
  music: (a) => (a.action === 'pause' ? 'Pausing the music' : a.action === 'next' ? 'Skipping ahead' : a.query ? `Putting on ${q(a.query, 30)}` : 'Putting the music on'),
  bedtime: () => 'Getting a story ready',
  rename_myself: () => 'Changing my name',
  skill_ideas: () => 'Thinking up ideas',
  improve_ideas: () => 'Thinking up ideas',
  choose_sketch: () => 'Choosing a sketch',
  add_task: (a) => (a.watch ? `Setting up a watch: ${q(a.title || a.watch, 34)}` : `Setting up your task: ${q(a.title || a.what, 34)}`),
  list_tasks: () => 'Checking your tasks',
  change_task: (a) => ({ pause: 'Pausing the task', resume: 'Resuming the task', delete: 'Removing the task', run_now: 'Starting the task now' })[a.action] || 'Changing the task',
  morning_briefing: (a) => (a.fresh ? 'Making your briefing' : 'Getting your briefing'),
  emails_to_answer: () => 'Looking for emails that need you',
  draft_email: () => 'Writing your draft',
  search_drive: (a) => (a.query ? `Searching your Drive for “${q(a.query, 30)}”` : 'Looking in your Drive'),
  read_drive_file: () => 'Reading your file',
  make_google_doc: (a) => `Making the Google Doc “${q(a.title, 28)}”`,
  make_google_sheet: (a) => `Making the Google Sheet “${q(a.title, 28)}”`,
  analyse_data: (a) => (a.title ? `Crunching the numbers: ${q(a.title, 32)}` : 'Crunching the numbers'),
  open_canvas: (a) => (a.title ? `Writing “${q(a.title, 32)}”` : 'Opening the writing'),
  edit_canvas: () => 'Rewriting it',
  switch_project: (a) => (/^(none|leave|close)$/i.test(a.name || '') ? 'Leaving the project' : `Opening the ${q(a.name, 30)} project`),
  project_note: () => 'Noting that in the project',
  set_mode: (a) => (a.mode === 'normal' ? 'Back to normal' : `Switching to ${q(a.mode, 20)} mode`),
  make_quiz: (a) => `Making quiz cards: ${q(a.topic, 32)}`,
  quiz: () => 'Picking a question',
  do_on_web: (a) => `Opening my browser: ${q(a.goal, 36)}`,
  save_place: (a) => (a.name ? `Saving ${q(a.name, 28)}` : 'Saving the place'),
  remind_at_place: (a) => (a.place ? `A reminder for ${q(a.place, 28)}` : 'Making a place reminder'),
  place_reminders: () => 'Checking your places',
  birthdays: () => 'Checking birthdays',
  add_spending: (a) => (a.remove_id ? 'Taking that off your spending' : 'Noting what you spent'),
  spending: () => 'Adding up your spending',
  link_google_tasks: () => 'Linking your Google Tasks',
  setup_guide: (a) => (a.skip ? 'Leaving that step out' : 'Checking what is set up'),
  start_cooking: (a) => `Putting up the recipe: ${q(a.title, 32)}`,
  cooking_step: (a) => ({ next: 'Next step', back: 'Back a step', repeat: 'Reading it again', goto: `Step ${+a.n || ''}`, ingredients: 'The ingredients', stop: 'Putting the recipe away' })[a.go] || 'The recipe',
  self_ideas: () => 'Thinking about what to build into myself',
  phone_her: (a) => (a?.how === 'call' ? 'Ringing your phone' : 'Texting your phone'),
  on_this_day: () => 'Looking back',
};
// These show themselves (or say nothing worth a line).
const SILENT = new Set(['express', 'remember', 'think_deeply', 'mark_answer']);

export function stepText(name, args = {}) {
  if (SILENT.has(name)) return '';
  const f = LABELS[name];
  try {
    if (f) return f(args || {});
  } catch {}
  return `Using ${String(name).replace(/_/g, ' ')}`;
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
// A word about how it went, when there is something to count.
export function stepDetail(result) {
  if (!result || typeof result !== 'object') return '';
  if (result.ok === false) return '';
  const n = (k) => (Array.isArray(result[k]) ? result[k].length : null);
  if (n('events') !== null) return plural(n('events'), 'event');
  if (n('places') !== null) return plural(n('places'), 'place');
  if (n('memories') !== null) return plural(n('memories'), 'memory', 'memories');
  if (n('facts') !== null) return plural(n('facts'), 'memory', 'memories');
  if (n('sources') !== null) return plural(n('sources'), 'source');
  if (n('emails') !== null) return plural(n('emails'), 'email');
  if (n('items') !== null) return plural(n('items'), 'item');
  if (n('tasks') !== null) return plural(n('tasks'), 'task');
  if (n('files') !== null) return plural(n('files'), 'file');
  if (typeof result.made === 'number') return plural(result.made, 'card');
  if (typeof result.charts === 'number' && result.charts) return plural(result.charts, 'chart');
  if (result.playing) return q(result.playing, 40);
  return '';
}

let seq = 0;
// Wraps one tool call: a step when it starts and one when it ends (with a tick or a cross).
export async function withSteps(name, args, fx, run) {
  const text = stepText(name, args);
  if (!text) return run();
  const id = `s${Date.now().toString(36)}${(seq++).toString(36)}`;
  fx({ type: 'step', id, text, phase: 'start' });
  let result;
  try {
    result = await run();
  } catch (e) {
    fx({ type: 'step', id, text, phase: 'end', ok: false });
    throw e;
  }
  fx({ type: 'step', id, text, phase: 'end', ok: result?.ok !== false && !result?.error, detail: stepDetail(result) });
  return result;
}
