// Real-time voice. Her browser streams microphone audio (16 kHz PCM) and camera frames to this server over a
// WebSocket; the server relays them to the Gemini Live API and streams the bear's voice (24 kHz PCM) back.
// Tools run here on the server, so the API key never reaches the browser. Sessions resume transparently
// when Google rotates the connection.
import { WebSocketServer } from 'ws';
import { ai, Modality, record, spendToday } from './gemini.js';
import { config } from './config.js';
import { persona, tools, executeTool } from './brain.js';
import { addTurn, writeDiaryEntry, history } from './memory.js';
import { onBuildEvent } from './builder.js';
import { log, clip } from './util.js';
import { milestonesSoon } from './milestones.js';

// Live models that refused enableAffectiveDialog (learned at runtime, kept until restart).
const noAffective = new Set();
const DEBUG = !!process.env.BEAR_DEBUG;

const sessions = new Set();

export function liveSessions() {
  return sessions.size;
}

// Lets the rest of the server whisper to every open conversation (e.g. "the build finished").
export function noteToSessions(text) {
  for (const s of sessions) s.note(text);
}

// Accepts one server or several (plain HTTP on this computer, HTTPS for her phone on the home Wi-Fi).
export function attachLive(servers, { isAuthed }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 6 * 1024 * 1024 });
  for (const server of [servers].flat()) {
    server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url, 'http://x');
      if (url.pathname !== '/live') return socket.destroy();
      if (!isAuthed(req)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        return socket.destroy();
      }
      wss.handleUpgrade(req, socket, head, (ws) => new LiveSession(ws, url.searchParams));
    });
  }

  onBuildEvent((ev) => {
    // Self-repair builds are announced by the doctor instead.
    if (ev.type !== 'done' || ev.origin === 'repair') return;
    const c = config();
    if (ev.ok) {
      noteToSessions(
        `Workshop note (not words from ${c.herName}): your build "${ev.name}" (skill id ${ev.skill}, version ${ev.version}) just finished and passed its tests. What it is: ${ev.summary} ${ev.howTo || ''} It is waiting for approval. Tell her it's ready, excitedly and briefly, and offer to open it (open_skill).`,
      );
    } else if (!ev.gaveUp) {
      noteToSessions(`Workshop note: the build of "${ev.name}" did not work out (${clip(ev.summary, 200)}). Tell her honestly and briefly, and offer to try again a different way.`);
    } else {
      noteToSessions(`Workshop note: you decided not to build "${ev.name}": ${clip(ev.summary, 300)}. Explain kindly.`);
    }
  });
}

class LiveSession {
  constructor(ws, params) {
    this.ws = ws;
    this.session = null;
    this.handle = null;
    this.pendingExpress = [];
    this.audioThisTurn = false;
    this.batch = { express: [], jobs: [] };
    this.batchTimer = null;
    this.ready = false;
    this.closed = false;
    this.queue = [];
    this.userTx = '';
    this.bearTx = '';
    this.turns = [];
    this.reconnects = 0;
    // Off unless config.json sets affectiveDialog: true (gemini-4-live refuses it).
    this.affective = !!config().affectiveDialog && !noAffective.has(config().models.live);
    this.greet = params.get('greet') !== '0';
    sessions.add(this);
    ws.on('message', (data, isBinary) => this.fromClient(data, isBinary));
    ws.on('close', () => this.shutdown());
    ws.on('error', () => this.shutdown());
    if (spendToday().sleepy) {
      this.send({ type: 'sleepy', reason: 'budget' });
      ws.close(1000, 'sleepy');
      return;
    }
    this.connect();
  }

  send(obj) {
    if (this.ws.readyState === 1) this.ws.send(JSON.stringify(obj));
  }

  async connect() {
    const c = config();
    const model = c.models.live;
    const cfg = {
      responseModalities: [Modality.AUDIO],
      systemInstruction: persona('live'),
      tools: tools('live'),
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: c.voice } } },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      contextWindowCompression: { slidingWindow: {} },
      sessionResumption: this.handle ? { handle: this.handle } : {},
      realtimeInputConfig: { automaticActivityDetection: { silenceDurationMs: 700, prefixPaddingMs: 200 } },
    };
    if (this.affective) cfg.enableAffectiveDialog = true;
    this.ready = false;
    let setupTimer;
    try {
      const opened = Date.now();
      this.session = await ai.live.connect({
        model,
        config: cfg,
        callbacks: {
          onopen: () => {},
          onmessage: (m) => this.fromGemini(m),
          onerror: (e) => log('live error', e?.message || e),
          onclose: (e) => this.geminiClosed(e),
        },
      });
      // If setup never completes (e.g. an option this model rejects), retry once without the extras.
      setupTimer = setTimeout(() => {
        if (!this.ready && !this.closed && this.affective) {
          log('live setup slow; retrying without affective dialog');
          this.affective = false;
          try {
            this.session?.close();
          } catch {}
        }
      }, 6000);
      this.setupTimer = setupTimer;
      log('live connected', model, `${Date.now() - opened}ms`);
    } catch (e) {
      log('live connect failed', e?.message);
      this.send({ type: 'error', message: 'Could not reach the voice service', detail: clip(e?.message, 200) });
      if (this.affective) {
        this.affective = false;
        return this.connect();
      }
    }
  }

  geminiClosed(e) {
    clearTimeout(this.setupTimer);
    this.ready = false;
    this.session = null;
    this.pendingExpress = [];
    this.audioThisTurn = false;
    if (this.closed) return;
    const code = e?.code;
    const reason = String(e?.reason || '');
    log('gemini live closed', code, clip(reason, 200));
    // Some live models accept the affective-dialog option at setup and only refuse it once audio flows
    // (close 1007). Remember that for this model and start a fresh session without it.
    if (this.affective && /affective/i.test(reason)) {
      this.affective = false;
      noAffective.add(config().models.live);
      this.handle = null;
    } else if (!this.everReady && this.affective && /unknown|invalid|not supported/i.test(reason + code)) {
      this.affective = false;
    }
    // A resumption handle for a session the service no longer knows: start over without it.
    if (/session not found|expired/i.test(reason)) this.handle = null;
    if (this.reconnects++ < 5) {
      this.send({ type: 'reconnecting' });
      setTimeout(() => !this.closed && this.connect(), Math.min(4000, 300 * this.reconnects));
    } else {
      this.send({ type: 'error', message: 'The voice connection keeps dropping', detail: clip(reason, 200) });
      this.ws.close(1011, 'upstream');
    }
  }

  // ---------- from Gemini ----------
  fromGemini(m) {
    if (m.setupComplete) {
      clearTimeout(this.setupTimer);
      const first = !this.everReady;
      this.ready = true;
      this.everReady = true;
      this.reconnects = 0;
      this.send({ type: 'ready', resumed: !first, voice: config().voice });
      for (const fn of this.queue.splice(0)) fn();
      if (first && this.greet && !this.handle) this.greeting();
    }
    const sc = m.serverContent;
    if (sc) {
      for (const p of sc.modelTurn?.parts || []) {
        if (p.inlineData?.data && p.inlineData.mimeType?.startsWith('audio/')) {
          const rate = +(/rate=(\d+)/.exec(p.inlineData.mimeType)?.[1] || 24000);
          if (rate !== this.rate) {
            this.rate = rate;
            this.send({ type: 'audioFormat', rate });
          }
          if (this.ws.readyState === 1) this.ws.send(Buffer.from(p.inlineData.data, 'base64'), { binary: true });
          this.audioThisTurn = true;
          if (this.pendingExpress.length) this.answerExpress(this.pendingExpress.splice(0), 'SILENT');
        }
      }
      if (sc.inputTranscription?.text) {
        this.userTx += sc.inputTranscription.text;
        this.send({ type: 'inTx', text: sc.inputTranscription.text });
      }
      if (sc.outputTranscription?.text) {
        this.bearTx += sc.outputTranscription.text;
        this.send({ type: 'outTx', text: sc.outputTranscription.text });
      }
      if (sc.interrupted) this.send({ type: 'interrupted' });
      if (sc.generationComplete) this.send({ type: 'generationComplete' });
      if (DEBUG && (sc.turnComplete || sc.generationComplete || sc.interrupted)) log('debug gemini', sc.turnComplete ? 'turnComplete' : '', sc.generationComplete ? 'generationComplete' : '', sc.interrupted ? 'interrupted' : '', 'said:', clip(this.bearTx, 60));
      if (sc.turnComplete) {
        this.closeBatch();
        this.settleExpress();
        this.flushTurn();
        this.send({ type: 'turnComplete' });
      }
    }
    if (m.toolCall?.functionCalls?.length) {
      if (DEBUG) log('debug toolCall', m.toolCall.functionCalls.map((c) => c.name).join(','));
      this.runTools(m.toolCall.functionCalls);
    }
    if (DEBUG && m.toolCallCancellation) log('debug toolCallCancellation', JSON.stringify(m.toolCallCancellation));
    if (m.usageMetadata) {
      record('live', config().models.live, m.usageMetadata);
      if (spendToday().sleepy) {
        this.send({ type: 'sleepy', reason: 'budget' });
        setTimeout(() => this.ws.close(1000, 'sleepy'), 8000);
      }
    }
    if (m.sessionResumptionUpdate?.resumable && m.sessionResumptionUpdate.newHandle) this.handle = m.sessionResumptionUpdate.newHandle;
    if (m.goAway) {
      log('live goAway', m.goAway.timeLeft);
      // Reconnect early with the resumption handle so she never notices.
      setTimeout(() => {
        try {
          this.session?.close();
        } catch {}
      }, 500);
    }
  }

  flushTurn() {
    const u = this.userTx.trim();
    const b = this.bearTx.trim();
    if (u) {
      addTurn('user', u, { via: 'voice', newTurn: true });
      this.turns.push({ role: 'user', text: u });
      milestonesSoon();
    }
    if (b) {
      addTurn('bear', b, { via: 'voice', newTurn: true });
      this.turns.push({ role: 'bear', text: b });
    }
    this.userTx = '';
    this.bearTx = '';
  }

  // Gemini sends each tool call of a turn as its own message and treats every answer as a cue to speak, so
  // answering calls one by one made the bear talk once per call. Calls are collected until the turn ends
  // (or a short pause) and answered together in one message.
  // express (face and body) is non-blocking, and its answer decides whether the model speaks next:
  //  - with other calls: it rides along SILENT; their answers make the model say its reply;
  //  - alone, with audio already flowing: SILENT, the model just keeps talking;
  //  - alone, and the turn ended with nothing said: WHEN_IDLE, so the model goes on to say its reply.
  runTools(calls) {
    const fx = (effect) => this.send({ type: 'fx', fx: effect });
    for (const c of calls) {
      if (c.name === 'express') {
        executeTool(c.name, c.args || {}, fx).catch(() => {});
        this.batch.express.push(c);
      } else {
        this.send({ type: 'tool', name: c.name, args: c.args || {} });
        this.batch.jobs.push(
          executeTool(c.name, c.args || {}, fx)
            .catch((e) => ({ ok: false, error: clip(e.message, 200) }))
            .then((response) => ({ id: c.id, name: c.name, response })),
        );
      }
    }
    clearTimeout(this.batchTimer);
    this.batchTimer = setTimeout(() => this.closeBatch(), 400);
  }

  closeBatch() {
    clearTimeout(this.batchTimer);
    const b = this.batch;
    this.batch = { express: [], jobs: [] };
    if (!b.jobs.length) {
      for (const c of b.express) {
        const entry = { id: c.id, name: c.name, wake: true, turns: 0 };
        if (this.audioThisTurn) this.answerExpress([entry], 'SILENT');
        else this.pendingExpress.push(entry);
      }
      return;
    }
    const session = this.session;
    Promise.all(b.jobs).then((answers) => {
      const functionResponses = [...answers, ...b.express.map((c) => ({ id: c.id, name: c.name, response: { ok: true }, scheduling: 'SILENT' }))];
      if (session !== this.session) return; // reconnected meanwhile: those calls belong to a closed session
      try {
        if (DEBUG) log('debug tool answers', functionResponses.map((r) => r.name).join(','), clip(JSON.stringify(answers.map((r) => r.response)), 160));
        this.session?.sendToolResponse({ functionResponses });
      } catch (e) {
        log('sendToolResponse failed', e.message);
      }
    });
  }

  answerExpress(list, scheduling) {
    if (!list.length) return;
    try {
      if (DEBUG) log('debug express answer', scheduling, list.length);
      this.session?.sendToolResponse({ functionResponses: list.map((e) => ({ id: e.id, name: e.name, response: { ok: true }, scheduling })) });
    } catch (e) {
      log('express response failed', e.message);
    }
  }

  settleExpress() {
    if (this.pendingExpress.length) {
      const keep = [];
      const wake = [];
      const silent = [];
      for (const e of this.pendingExpress) {
        if (e.wake && !this.audioThisTurn) wake.push(e);
        else if (++e.turns >= 2) silent.push(e);
        else keep.push(e);
      }
      this.pendingExpress = keep;
      this.answerExpress(wake, 'WHEN_IDLE');
      this.answerExpress(silent, 'SILENT');
    }
    this.audioThisTurn = false;
  }

  // ---------- from her browser ----------
  whenReady(fn) {
    if (this.ready && this.session) fn();
    else this.queue.push(fn);
  }

  fromClient(data, isBinary) {
    if (this.closed) return;
    if (isBinary) {
      if (!this.ready || !this.session) return; // drop audio while (re)connecting
      try {
        this.session.sendRealtimeInput({ audio: { data: Buffer.from(data).toString('base64'), mimeType: 'audio/pcm;rate=16000' } });
      } catch {}
      return;
    }
    let msg;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return;
    }
    if (DEBUG && msg.type !== 'video' && msg.type !== 'ping') log('debug client→', msg.type, clip(msg.text || '', 90));
    switch (msg.type) {
      case 'text':
        if (!msg.text?.trim()) return;
        this.whenReady(() => this.session.sendClientContent({ turns: [{ role: 'user', parts: [{ text: String(msg.text).slice(0, 4000) }] }], turnComplete: true }));
        break;
      case 'photo':
        if (!msg.data) return;
        this.whenReady(() =>
          this.session.sendClientContent({
            turns: [
              {
                role: 'user',
                parts: [
                  { inlineData: { mimeType: msg.mime || 'image/jpeg', data: msg.data } },
                  { text: msg.text ? String(msg.text).slice(0, 1000) : '(She is showing you this through her camera.)' },
                ],
              },
            ],
            turnComplete: true,
          }),
        );
        break;
      case 'video':
        if (!msg.data || !this.ready) return;
        try {
          this.session.sendRealtimeInput({ video: { data: msg.data, mimeType: 'image/jpeg' } });
        } catch {}
        break;
      case 'audioEnd':
        if (this.ready) {
          try {
            this.session.sendRealtimeInput({ audioStreamEnd: true });
          } catch {}
        }
        break;
      case 'note':
        this.note(String(msg.text || '').slice(0, 1500));
        break;
      case 'ping':
        this.send({ type: 'pong' });
        break;
    }
  }

  note(text) {
    if (!text) return;
    this.whenReady(() => this.session.sendClientContent({ turns: [{ role: 'user', parts: [{ text: `[${text}]` }] }], turnComplete: true }));
  }

  greeting() {
    const c = config();
    const h = history();
    const last = h.at(-1);
    let since = 'for the very first time ever';
    if (last) {
      const mins = (Date.now() - Date.parse(last.at)) / 60000;
      since = mins < 10 ? 'again after a short break' : mins < 180 ? `again after about ${Math.round(mins / 10) * 10} minutes` : mins < 60 * 36 ? `again after ${Math.round(mins / 60)} hours` : `again after ${Math.round(mins / 1440)} days`;
    }
    this.note(`App note (not words from ${c.herName}): she just opened you ${since}. Greet her in one or two short sentences${last ? ', maybe picking up something from before' : ' and introduce yourself'}.`);
  }

  shutdown() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.setupTimer);
    sessions.delete(this);
    this.flushTurn();
    try {
      this.session?.close();
    } catch {}
    const turns = this.turns;
    if (turns.length >= 4) writeDiaryEntry(turns).catch((e) => log('diary failed', e.message));
  }
}
