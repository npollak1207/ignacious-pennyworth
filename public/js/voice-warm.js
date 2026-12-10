// Voice that starts at once. A live session is opened ahead of time (shortly after the app opens, when it
// comes back on screen, and the moment her finger lands on the mic) and handed over when she taps. Until
// then it just waits on the server: no microphone, no audio sent, no turns, so nothing is billed (the Live
// API bills per turn). The server closes it after 90 seconds unused, and it is closed when the app is hidden.
export function setupWarmVoice(app) {
  let warm = null;
  const open = () => {
    if (warm || app.session.on || app.sleepy || document.hidden || !app.state) return;
    let ws;
    try {
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/live?warm=1`);
    } catch {
      return;
    }
    ws.binaryType = 'arraybuffer';
    const w = { ws, msgs: [] };
    ws.onmessage = (e) => w.msgs.push(e);
    ws.onclose = () => {
      if (warm === w) warm = null;
    };
    ws.onerror = () => {};
    warm = w;
  };
  const close = () => {
    const w = warm;
    warm = null;
    try {
      w?.ws.close();
    } catch {}
  };
  // startVoice takes it: { ws, msgs } (messages that already arrived, like "ready"), or null.
  app.takeWarmVoice = () => {
    const w = warm;
    warm = null;
    return w && w.ws.readyState <= 1 ? w : null;
  };
  setTimeout(open, 1500);
  document.addEventListener('visibilitychange', () => (document.hidden ? close() : setTimeout(open, 600)));
  for (const sel of ['#btnMic', '#runnerMic']) document.querySelector(sel)?.addEventListener('pointerdown', open);
}
