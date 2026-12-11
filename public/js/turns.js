// Which pose his body holds from moment to moment in a conversation (pure, so it can be tested in Node).
//
// s: {
//   sleepy, playing (his voice is coming out), building, voice (a voice chat is open and ready),
//   awaiting (she has said something and his answer has not started), awaitingMs (how long that has been),
//   herQuietMs (ms since her microphone last heard her), typingMs (ms since she last typed a key)
// }
//
// In a voice chat her words are transcribed while she is still talking, so "awaiting" starts long before she
// finishes. He keeps listening while she talks and for a moment after she stops (taking it in, a small nod);
// the thinking pose (eyes up, paw to the chin) only comes when an answer takes a moment.
export const STILL_TALKING_MS = 600;
export const TAKE_IN_MS = 1100;
export const TYPING_MS = 2500;

export function pickMode(s) {
  if (s.sleepy) return 'sleepy';
  if (s.playing) return 'idle';
  if (s.awaiting) {
    if (s.herQuietMs < STILL_TALKING_MS) return 'listening';
    return Math.min(s.awaitingMs, s.herQuietMs) < TAKE_IN_MS ? 'listening' : 'thinking';
  }
  if (s.voice && s.herQuietMs < STILL_TALKING_MS) return 'listening';
  if (s.typingMs < TYPING_MS) return 'listening';
  if (s.building) return 'building';
  if (s.voice) return 'listening';
  return 'idle';
}
