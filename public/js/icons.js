// Line icons (24x24, 1.6px strokes, round joins). Used everywhere instead of emoji.
// Also imported by the server: skills pick one of SKILL_ICONS as their symbol.

const D = (r) => `<circle cx="${r[0]}" cy="${r[1]}" r="${r[2] || 1.1}" fill="currentColor" stroke="none"/>`;

export const ICONS = {
  // ----- interface -----
  mic: '<rect x="9" y="3" width="6" height="11.5" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M9 21h6"/>',
  'mic-off': '<rect x="9" y="3" width="6" height="11.5" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M9 21h6M4 4l16 16"/>',
  camera: '<path d="M3.5 8.5A1.5 1.5 0 0 1 5 7h2.2l1.6-2.2h6.4L16.8 7H19a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z"/><circle cx="12" cy="12.8" r="3.4"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6.5 10h1M10.5 10h1M14.5 10h1M7.5 14h9"/>',
  send: '<path d="M12 19V5.5M6.5 11L12 5.5 17.5 11"/>',
  sliders: '<path d="M4 7h9.5M18.5 7H20M4 17h3.5M12.5 17H20"/><circle cx="16" cy="7" r="2.3"/><circle cx="10" cy="17" r="2.3"/>',
  journal: '<path d="M5.5 5A2 2 0 0 1 7.5 3H19v15H7.5a2 2 0 0 0-2 2z"/><path d="M5.5 20a2 2 0 0 0 2 1.5H19V18M9.5 7.5h5.5"/>',
  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  back: '<path d="M14.5 5.5L8 12l6.5 6.5"/>',
  down: '<path d="M12 5v13.5M6.5 13l5.5 5.5 5.5-5.5"/>',
  search: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5.5 5.5"/>',
  copy: '<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2"/><path d="M15.5 8.5V5.5a1.5 1.5 0 0 0-1.5-1.5H5.5A1.5 1.5 0 0 0 4 5.5V14a1.5 1.5 0 0 0 1.5 1.5h3"/>',
  stop: '<rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none"/>',
  minus: '<path d="M6 12h12"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  'check-circle': '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 12.3l2.4 2.4 4.6-4.9"/>',
  'x-circle': '<circle cx="12" cy="12" r="8.5"/><path d="M9.2 9.2l5.6 5.6M14.8 9.2l-5.6 5.6"/>',
  alert: '<path d="M12 4l8.5 15h-17z"/><path d="M12 10v4"/>' + D([12, 16.6, 0.9]),
  'chevron-right': '<path d="M9.5 5.5L16 12l-6.5 6.5"/>',
  'chevron-down': '<path d="M5.5 9.5L12 16l6.5-6.5"/>',
  'arrow-left': '<path d="M19 12H5.5M11 6.5L5.5 12l5.5 5.5"/>',
  trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10.5 11v5M13.5 11v5"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>',
  speaker: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  hammer: '<path d="M14 9.5L5 18.5a1.8 1.8 0 0 0 2.5 2.5l9-9"/><path d="M12 7.5l3-3.5c2 0 4 .8 5.5 2.5l-2 1 .5 2.5-3 3z"/>',
  wrench: '<path d="M15 4.5a4.5 4.5 0 0 0-4.3 5.9l-6.2 6.2a2.1 2.1 0 0 0 3 3l6.2-6.2A4.5 4.5 0 0 0 19.5 9l-2.8 2.8-2.8-.7-.7-2.8z"/>',
  hanger: '<path d="M12 8a2 2 0 1 1 2-2c0 1.1-.9 1.5-1.4 1.9-.4.3-.6.7-.6 1.1v.6"/><path d="M12 9.6L3.6 15.4c-.9.7-.4 2.1.7 2.1h15.4c1.1 0 1.6-1.4.7-2.1z"/>',
  popout: '<rect x="3" y="4.5" width="18" height="15" rx="2"/><rect x="12" y="11" width="6.5" height="6" rx="1"/>',
  refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4.5v4h-4"/>',
  undo: '<path d="M4.5 9.5h10a5 5 0 0 1 0 10h-4"/><path d="M8.5 5.5l-4 4 4 4"/>',
  play: '<path d="M8 5.5v13l10.5-6.5z"/>',
  pause: '<path d="M8.5 5.5v13M15.5 5.5v13"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
  wifi: '<path d="M3 9a13.5 13.5 0 0 1 18 0M6 12.4a9 9 0 0 1 12 0M9 15.7a4.5 4.5 0 0 1 6 0"/>' + D([12, 19, 1]),
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.5 3.5 5.3 3.5 8.5s-1.1 6-3.5 8.5c-2.4-2.5-3.5-5.3-3.5-8.5s1.1-6 3.5-8.5z"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.2"/><path d="M11 18.5h2"/>',
  shield: '<path d="M12 3l7 3v5.5c0 4.5-3 7.8-7 9.5-4-1.7-7-5-7-9.5V6z"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  ear: '<path d="M7 9a5 5 0 0 1 10 0c0 3.5-3 4.5-3 7.5a3 3 0 0 1-5.5 1.6"/><path d="M10 9.5a2 2 0 0 1 4 0c0 1.2-1 1.6-1.5 2.3"/>',
  chat: '<path d="M4.5 5.5h15v10h-8.2L7 19v-3.5H4.5z"/>',
  'new-chat': '<path d="M11.5 4.5H6a1.5 1.5 0 0 0-1.5 1.5v12A1.5 1.5 0 0 0 6 19.5h12a1.5 1.5 0 0 0 1.5-1.5v-5.5"/><path d="M17.6 3.9l2.5 2.5-7.4 7.4-3.2.7.7-3.2z"/>',
  chats: '<path d="M4.3 12a7.7 7.7 0 1 0 2.3-5.5"/><path d="M4 3.8v3.7h3.7"/><path d="M12 8v4.2l2.8 1.8"/>',
  moonzz: '<path d="M18.5 14A7.5 7.5 0 0 1 9 4.5a7.5 7.5 0 1 0 9.5 9.5z"/><path d="M15 3.5h3.5L15 7.5h3.5"/>',
  // ----- weather -----
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>',
  cloud: '<path d="M7 18.5h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7 11a3.75 3.75 0 0 0 0 7.5z"/>',
  rain: '<path d="M7 15h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7 7.5a3.75 3.75 0 0 0 0 7.5z"/><path d="M8.5 18l-1 2.5M12.5 18l-1 2.5M16.5 18l-1 2.5"/>',
  snow: '<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M9.5 4.5L12 6.5l2.5-2M9.5 19.5l2.5-2 2.5 2"/>',
  storm: '<path d="M7 14h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7 6.5a3.75 3.75 0 0 0 0 7.5z"/><path d="M12.5 14l-2 3.5h3l-2 3.5"/>',
  fog: '<path d="M4 9h16M6 13h12M4 17h16"/>',
  // ----- things a skill can be -----
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  timer: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 13.5v-4M9.5 2.5h5M18.3 6.7l1.5-1.5"/>',
  screen: '<rect x="2.5" y="4" width="19" height="12.5" rx="1.8"/><path d="M8.5 20.5h7M12 16.5v4"/>',
  file: '<path d="M6.5 3h7.5l4.5 4.5V20a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M13.5 3v5h5M8.5 12.5h7M8.5 16h5"/>',
  star: '<path d="M12 3.8l2.5 5.2 5.6.7-4.1 3.9 1 5.6L12 16.5l-5 2.7 1-5.6-4.1-3.9 5.6-.7z"/>',
  heart: '<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z"/>',
  gamepad: '<path d="M7.5 8h9a4.5 4.5 0 0 1 4.4 5.4l-.6 3a2.5 2.5 0 0 1-4.3 1.2L14.5 16h-5L8 17.6a2.5 2.5 0 0 1-4.3-1.2l-.6-3A4.5 4.5 0 0 1 7.5 8z"/><path d="M8 11v3M6.5 12.5h3"/>' + D([15.5, 11.5]) + D([17.5, 13.5]),
  puzzle: '<path d="M5 7.5h3.2a2.3 2.3 0 1 1 4.6 0H16v3.2a2.3 2.3 0 1 1 0 4.6V19H5z"/>',
  dice: '<rect x="4" y="4" width="16" height="16" rx="3"/>' + D([8.5, 8.5]) + D([15.5, 8.5]) + D([12, 12]) + D([8.5, 15.5]) + D([15.5, 15.5]),
  music: '<path d="M9 18V5.5l11-2V16"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
  book: '<path d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5zM12 6.5v13"/>',
  pencil: '<path d="M15.5 4.5l4 4L8 20H4v-4z"/><path d="M13 7l4 4"/>',
  list: '<path d="M10 6.5h10M10 12h10M10 17.5h10M3.5 6.5l1.5 1.5 2.5-3M3.5 12l1.5 1.5 2.5-3M4 17.5h2.5"/>',
  clipboard: '<rect x="5" y="4.5" width="14" height="16.5" rx="2.5"/><path d="M9 4.5V3.8c0-.7.6-1.3 1.3-1.3h3.4c.7 0 1.3.6 1.3 1.3v.7M9 4.5h6v2H9z"/>',
  leaf: '<path d="M5 19.5c0-8 5-13.5 14.5-13.5 0 9-5 14-13 14"/><path d="M5 19.5c3-4 6-6.5 9.5-8.5"/>',
  pin: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  cup: '<path d="M4.5 9h12v5a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5z"/><path d="M16.5 10.5h1.5a2.5 2.5 0 0 1 0 5h-1.8M8.5 3.5V6M12.5 3.5V6"/>',
  gift: '<rect x="4" y="9" width="16" height="11.5" rx="1.5"/><path d="M3 9h18M12 9v11.5M12 9c-1.5-3.5-5.5-4.5-5.5-2 0 1.5 2.5 2 5.5 2zM12 9c1.5-3.5 5.5-4.5 5.5-2 0 1.5-2.5 2-5.5 2z"/>',
  trophy: '<path d="M8 4.5h8v5a4 4 0 0 1-8 0z"/><path d="M8 6.5H5a3 3 0 0 0 3 4M16 6.5h3a3 3 0 0 1-3 4M12 13.5V17M9 20.5h6M10 17h4l.5 3.5h-5z"/>',
  chart: '<path d="M4 20h16M7 16.5v-5M12 16.5V7M17 16.5v-8"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="9.5" r="1.6"/><path d="M4 17l5-5 4 4 2.5-2.5 4.5 4.5"/>',
  mail: '<rect x="3" y="5.5" width="18" height="13" rx="2"/><path d="M3.5 7l8.5 6.5L20.5 7"/>',
  bulb: '<path d="M9.5 18h5M10.5 21h3"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.4 1.1 2.2v.1h5V16c0-.8.4-1.6 1.1-2.2A6 6 0 0 0 12 3z"/>',
  sparkle: '<path d="M12 3.5l1.8 5.2 5.2 1.8-5.2 1.8L12 17.5l-1.8-5.2L5 10.5l5.2-1.8z"/><path d="M18.5 16v4M16.5 18h4"/>',
  flame: '<path d="M12 21a6 6 0 0 0 6-6c0-4-3-6-4-9.5-1 2-2 3-3.5 3C9 7 8.5 5.5 9 4 6.5 6 6 9.5 6 15a6 6 0 0 0 6 6z"/>',
  plane: '<path d="M21 4L3 11l6.5 2.5L12 20l3-5.5"/><path d="M9.5 13.5L21 4"/>',
  home: '<path d="M4 11l8-6.5 8 6.5V20h-5.5v-5h-5v5H4z"/>',
  palette: '<path d="M12 3.5a8.5 8.5 0 0 0 0 17c1.2 0 1.8-.8 1.8-1.7 0-1.4-1.2-1.8-1.2-3 0-1 .8-1.8 1.8-1.8h2.3A3.8 3.8 0 0 0 20.5 10 7.5 7.5 0 0 0 12 3.5z"/>' + D([7.8, 11]) + D([10, 7.3]) + D([14.5, 7.3]),
  bag: '<path d="M5 8h14l-1 12.5H6z"/><path d="M9 8V6.5a3 3 0 0 1 6 0V8"/>',
  dumbbell: '<path d="M6.5 7.5v9M17.5 7.5v9M3.5 10v4M20.5 10v4M6.5 12h11"/>',
  smile: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 14a4.5 4.5 0 0 0 7 0"/>' + D([9.3, 9.8]) + D([14.7, 9.8]),
  paw: '<ellipse cx="12" cy="15.5" rx="4.6" ry="3.8"/><circle cx="6.3" cy="10.2" r="1.8"/><circle cx="9.6" cy="6.8" r="1.9"/><circle cx="14.4" cy="6.8" r="1.9"/><circle cx="17.7" cy="10.2" r="1.8"/>',
};

// Symbols a skill may choose (the workshop lists these in its brief).
export const SKILL_ICONS = ['calendar', 'clock', 'timer', 'star', 'heart', 'gamepad', 'puzzle', 'dice', 'music', 'book', 'pencil', 'list', 'leaf', 'pin', 'cup', 'gift', 'trophy', 'chart', 'camera', 'image', 'mail', 'bulb', 'sparkle', 'bell', 'flame', 'plane', 'home', 'palette', 'bag', 'dumbbell', 'smile', 'chat', 'sun', 'moon', 'cloud', 'paw'];

const GUESS = [
  [/count ?down|birthday|anniversar|date|calendar|event|days until/, 'calendar'],
  [/timer|pomodoro|focus|stopwatch/, 'timer'],
  [/quiz|trivia|riddle|fact/, 'bulb'],
  [/puzzle|word|crossword|sudoku|match/, 'puzzle'],
  [/dice|roll|random|decide|picker|coin/, 'dice'],
  [/game|catch|play|arcade|score/, 'gamepad'],
  [/music|song|sing|playlist|piano|beat/, 'music'],
  [/plant|garden|water|flower|tree/, 'leaf'],
  [/weather|rain|forecast/, 'cloud'],
  [/recipe|cook|coffee|tea|drink|meal|food|bak/, 'cup'],
  [/workout|gym|exercise|steps|run|yoga|stretch/, 'dumbbell'],
  [/journal|diary|note|write|poem|story/, 'pencil'],
  [/list|todo|to-do|grocer|shopping|chore|habit|track/, 'list'],
  [/travel|trip|flight|vacation/, 'plane'],
  [/photo|picture|album|draw|paint|art|color/, 'palette'],
  [/money|budget|spend|save|bill/, 'chart'],
  [/mood|feel|gratitude|happy/, 'smile'],
  [/sleep|night|dream|bed/, 'moon'],
  [/love|us|kiss|date night|romance|heart/, 'heart'],
  [/remind|alarm|notify/, 'bell'],
  [/letter|message|mail/, 'mail'],
  [/book|read/, 'book'],
  [/gift|present|wish/, 'gift'],
];

export function guessIcon(text) {
  const t = String(text || '').toLowerCase();
  for (const [re, name] of GUESS) if (re.test(t)) return name;
  return 'sparkle';
}

export function validIcon(name) {
  return SKILL_ICONS.includes(name) ? name : null;
}

// Markup for an icon. cls is an optional class; size is set by CSS (1em by default).
export function icon(name, cls = '') {
  const body = ICONS[name] || ICONS.sparkle;
  return `<svg class="ic${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

// Fills every <span data-icon="name"> under root (static markup in index.html).
export function hydrateIcons(root = document) {
  for (const el of root.querySelectorAll('[data-icon]')) if (!el.firstElementChild) el.innerHTML = icon(el.dataset.icon);
}
