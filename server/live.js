// Real-time voice. Her browser streams microphone audio (16 kHz PCM) and camera frames to this server over a
// WebSocket; the server relays them to the Gemini Live API and streams the bear's voice (24 kHz PCM) back.
// Tools run here on the server, so the API key never reaches the browser. Sessions resume transparently
// when Google rotates the connection.
import { WebSocketServer } from 'ws';
import { ai, Modality, record, spendToday, outOfCredit } from './gemini.js';
import { config } from './config.js';
import { persona, tools, executeTool, deepThink, toolHooks } from './brain.js';
import { addTurn, addMediaTurn, writeDiaryEntry, history, relevantMemories, coreFacts } from './memory.js';
import { saveHerPictures, publicItem, historyText } from './media.js';
import { sourcesFrom, saveSources, landSources, mergeGrounding, searched } from './web.js';
import { conversationEnded } from './loops.js';
import { situationLines, cleanSenses, doingLine } from './situation.js';
import { noteReply } from './gaps.js';
import { noteFriction, noteTurn, noteCallWords, SLOW_CALL_MS, NOT_CODE } from './selfwork.js';
import { thinkLimits } from './think.js';
import { setReaction, shareLabel } from './share.js';
import { onBuildEvent } from './builder.js';
import { log, clip } from './util.js';
import { milestonesSoon } from './milestones.js';
import { callItem } from './moments.js';
import { herDoc, readDoc } from './docs.js';
import { practising } from './modes.js';
import { VoiceCheck } from './voiceid.js';

// Live models that refused enableAffectiveDialog (learned at runtime, kept until restart).
const noAffective = new Set();
const noLanguage = new Set();
// Live models that insist on a thinking level (the extended-thinking ones): learned at runtime too.
const needsThinking = new Set();
// Live models that refuse "scheduling" on tool answers (close 1007): they get plain answers.
const noScheduling = new Set();
const plainAnswers = (model) => noScheduling.has(model) || /thinking/i.test(model);
const DEBUG = !!process.env.BEAR_DEBUG;

export const LIVE_VOICE_STYLE =
  'Spoken voice style: speak with warm, soft, unhurried teddy-bear phrasing rather than clipped or brisk assistant cadence. Take small natural breath pauses at commas, dashes and between thoughts, and let sentence endings settle gently.';

const sessions = new Set();

// A pre-warmed session (the app opened it ahead of time so voice starts at once) is not a conversation
// until she taps the mic: it is not counted, gets no notes, sends no audio and never speaks.
export function liveSessions() {
  let n = 0;
  for (const s of sessions) if (s.active) n++;
  return n;
}

// Lets the rest of the server whisper to every open conversation (e.g. "the build finished").
export function noteToSessions(text) {
  for (const s of sessions) if (s.active) s.note(text);
}

// How long a warm session waits for her to tap before it is closed. Nothing is billed while it waits: the
// Live API bills per turn, and a warm session has no turns and receives no audio.
const WARM_IDLE_MS = 90_000;
const SHARED_ID = /\(shared item (s[a-z0-9]+)\)/;

// Accepts one server or several (plain HTTP on this computer, HTTPS for her phone on the home Wi-Fi).
// route(req, socket, head): true when the connection was passed on elsewhere (someone's own bear, bears.js).
export function attachLive(servers, { isAuthed, route }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 6 * 1024 * 1024 });
  for (const server of [servers].flat()) {
    server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url, 'http://x');
      if (url.pathname !== '/live') return socket.destroy();
      if (route?.(req, socket, head)) return;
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

// Exported so the voice eval (scripts/talk-eval.mjs --voice) can drive a real session through a stand-in socket.
export class LiveSession {
  constructor(ws, params) {
    this.ws = ws;
    this.session = null;
    this.handle = null;
    this.pendingExpress = [];
    this.audioThisTurn = false;
    this.batch = { express: [], jobs: [] };
    this.batchTimer = null;
    this.pendingMedia = [];
    this.herMedia = [];
    this.ready = false;
    this.closed = false;
    this.queue = [];
    this.userTx = '';
    this.bearTx = '';
    this.turns = [];
    // (whether it sounds like her, if she taught him her voice: voiceid.js)
    this.voiceCheck = new VoiceCheck();
    this.reconnects = 0;
    // When her words last came in, until his voice answers them (how long she waits for him, on a call).
    this.herAt = 0;
    // Deep thoughts running in the background (think_deeply is non-blocking): call id -> { ctl, timer }.
    this.thinks = new Map();
    // How she seems, from the camera (a few plain words; only sent when she switched that on).
    this.senses = '';
    this.doing = ''; // what he was doing on her screen when she started (one line, see setDoing)
    this.contextAt = Date.now();
    // Off unless config.json sets affectiveDialog: true (gemini-4-live refuses it).
    this.affective = !!config().affectiveDialog && !noAffective.has(config().models.live);
    this.greet = params.get('greet') !== '0';
    // ?call=<id>: she is answering a call he planned (the greeting becomes his side of the call).
    if (params.get('call')) this.call = callItem(String(params.get('call')).slice(0, 40), { answered: true })?.text || 'just to hear your voice';
    this.active = params.get('warm') !== '1';
    this.startedAt = Date.now();
    if (!this.active) {
      this.warmTimer = setTimeout(() => {
        if (!this.active && !this.closed) this.ws.close(1000, 'idle');
      }, WARM_IDLE_MS);
    }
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
      systemInstruction: `${persona('live', { senses: this.senses })}\n\n${LIVE_VOICE_STYLE}`,
      tools: tools('live'),
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: c.voice } }, ...(c.accent && !noLanguage.has(model) && !practising() ? { languageCode: c.accent } : {}) },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      contextWindowCompression: { slidingWindow: {} },
      sessionResumption: this.handle ? { handle: this.handle } : {},
      realtimeInputConfig: { automaticActivityDetection: { silenceDurationMs: 700, prefixPaddingMs: 200 } },
    };
    // think.liveLevel in data/config.json picks it (default LOW, to keep the first word quick).
    if (needsThinking.has(model) || /thinking/i.test(model)) cfg.thinkingConfig = { thinkingLevel: c.think?.liveLevel || 'LOW' };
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
      log('live connected', model, `${Date.now() - opened}ms`, this.active ? '' : '(warm)');
      // setupComplete can arrive before connect() resolves; anything queued meanwhile (the greeting, words
      // she typed) goes out now.
      this.drain();
    } catch (e) {
      log('live connect failed', e?.message);
      if (outOfCredit(e?.message)) return this.noCredit(e?.message);
      this.send({ type: 'error', message: 'Could not reach the voice service', detail: clip(e?.message, 200) });
      if (this.affective) {
        this.affective = false;
        return this.connect();
      }
    }
  }

  // Google's account has no credit left: trying again only fails again, so say so and stop.
  noCredit(why) {
    if (this.closed) return;
    this.send({ type: 'error', kind: 'credit', message: "He can't talk right now: his Google AI account is out of credit and needs topping up", detail: clip(why, 200) });
    this.ws.close(1011, 'no credit');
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
    // A live model that refuses the accent's language code: remember it and carry on without (the persona still asks for the accent).
    if (/language/i.test(reason) && !noLanguage.has(config().models.live)) noLanguage.add(config().models.live);
    if (/thinking level must be specified/i.test(reason)) needsThinking.add(config().models.live);
    if (/scheduling is not supported/i.test(reason)) noScheduling.add(config().models.live);
    if (outOfCredit(reason)) return this.noCredit(reason);
    // A resumption handle for a session the service no longer knows: start over without it.
    if (/session not found|expired/i.test(reason)) this.handle = null;
    if (this.reconnects++ < 5) {
      this.send({ type: 'reconnecting' });
      setTimeout(() => !this.closed && this.connect(), Math.min(4000, 300 * this.reconnects));
    } else {
      this.send({ type: 'error', message: 'The voice connection keeps dropping', detail: clip(reason, 200) });
      // (a dropped call, for his own work on himself; not the network, or Google's daily limits)
      if (!NOT_CODE.test(reason)) noteFriction('dropped', { text: `closed ${code ?? ''} ${clip(reason, 120)}`.trim(), via: 'call' });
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
      if (DEBUG) log('debug live ready', `${Date.now() - this.startedAt}ms`, this.active ? '' : '(warm)');
      this.drain();
      if (first && this.greet && !this.handle && this.active) this.greeting();
    }
    const sc = m.serverContent;
    if (searched(sc?.groundingMetadata)) this.grounding = mergeGrounding(this.grounding, sc.groundingMetadata);
    if (DEBUG && sc) {
      const keys = Object.keys(sc).filter((k) => !['modelTurn', 'outputTranscription', 'inputTranscription', 'turnComplete', 'generationComplete', 'interrupted'].includes(k));
      if (keys.length) log('debug serverContent', keys.join(','), sc.groundingMetadata ? JSON.stringify({ keys: Object.keys(sc.groundingMetadata), chunks: sc.groundingMetadata.groundingChunks?.length, queries: sc.groundingMetadata.webSearchQueries }) : clip(JSON.stringify(Object.fromEntries(keys.map((k) => [k, sc[k]]))), 300));
    }
    if (DEBUG) {
      const other = Object.keys(m).filter((k) => !['serverContent', 'toolCall', 'toolCallCancellation', 'usageMetadata', 'sessionResumptionUpdate', 'setupComplete'].includes(k));
      const odd = (sc?.modelTurn?.parts || []).filter((p) => !p.inlineData).map((p) => Object.keys(p).join('+'));
      if (other.length || odd.length) log('debug other', other.join(','), odd.join(','), clip(JSON.stringify(sc?.modelTurn?.parts?.filter((p) => !p.inlineData) || ''), 200));
    }
    if (sc) {
      for (const p of sc.modelTurn?.parts || []) {
        if (p.inlineData?.data && p.inlineData.mimeType?.startsWith('audio/')) {
          const rate = +(/rate=(\d+)/.exec(p.inlineData.mimeType)?.[1] || 24000);
          if (rate !== this.rate) {
            this.rate = rate;
            this.send({ type: 'audioFormat', rate });
          }
          if (this.ws.readyState === 1) this.ws.send(Buffer.from(p.inlineData.data, 'base64'), { binary: true });
          // His first sound after her words: how long she waited (a minute or more is not an answer to them).
          if (this.herAt && !this.audioThisTurn) {
            const ms = Date.now() - this.herAt;
            this.herAt = 0;
            if (ms < 60_000) {
              noteTurn(ms, true, { call: true });
              if (ms > SLOW_CALL_MS) noteFriction('slowcall', { ms, via: 'call' });
            }
          }
          this.audioThisTurn = true;
          if (this.pendingExpress.length) this.answerExpress(this.pendingExpress.splice(0), 'SILENT');
        }
      }
      if (sc.inputTranscription?.text) {
        this.userTx += sc.inputTranscription.text;
        if (!this.audioThisTurn) this.herAt = Date.now();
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
        // (answered, or not something he answers: the wait is measured from her next words)
        if (this.audioThisTurn) this.herAt = 0;
        this.closeBatch();
        this.settleExpress();
        this.flushTurn();
        this.send({ type: 'turnComplete' });
        this.refreshContext();
      }
    }
    if (m.toolCall?.functionCalls?.length) {
      if (DEBUG) log('debug toolCall', m.toolCall.functionCalls.map((c) => c.name).join(','));
      this.runTools(m.toolCall.functionCalls);
    }
    if (m.toolCallCancellation?.ids?.length) {
      if (DEBUG) log('debug toolCallCancellation', JSON.stringify(m.toolCallCancellation));
      // She interrupted and the model dropped those calls: stop thinking about them.
      for (const id of m.toolCallCancellation.ids) this.stopThink(id);
    }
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

  // After each thing said: if two turns in a row clearly sound like someone else, he is told quietly (and again
  // when it is her). Only when she taught him her voice (voiceid.js).
  whoIsTalking() {
    let changed = null;
    try {
      changed = this.voiceCheck.endTurn();
    } catch {}
    if (!changed || !this.session) return;
    const c = config();
    const name = c.herName || 'her';
    const text =
      changed === 'other'
        ? `[Context update, not words from ${name}; don't reply to it, and don't mention it unless it fits: the voice talking now does not sound like ${name}'s (she taught you her voice). Be warm and friendly with whoever it is, but keep her private things to yourself (her messages, reminders, plans, health, money, what she has told you) until it sounds like her again or she says it is her.]`
        : `[Context update, not words from ${name}; don't reply to it: it sounds like ${name} again.]`;
    log('voice check', changed === 'other' ? 'someone else is talking' : 'her again');
    try {
      this.session.sendClientContent({ turns: [{ role: 'user', parts: [{ text }] }], turnComplete: false });
    } catch {}
  }

  flushTurn() {
    const u = this.userTx.trim();
    const b = this.bearTx.trim();
    if (u) {
      this.whoIsTalking();
      addTurn('user', u, { via: 'voice', newTurn: true, media: this.herMedia.splice(0) });
      // (she could not hear him, or he got something wrong: counted for his work on himself, never kept as words)
      noteCallWords(u);
      this.turns.push({ role: 'user', text: u });
      milestonesSoon();
      this.lastHer = u;
      this.memoryNote(u);
    }
    for (const m of this.pendingMedia.splice(0)) addMediaTurn(m.item.id, m.text, { via: 'voice' });
    if (b) {
      addTurn('bear', b, { via: 'voice', newTurn: true });
      this.turns.push({ role: 'bear', text: b });
      if (this.pendingShare) {
        setReaction(this.pendingShare, b);
        this.pendingShare = null;
      }
      // "I can't do that": what she asked is remembered as something he might learn.
      if (this.lastHer) noteReply({ her: this.lastHer, bear: b });
      this.lastHer = '';
    }
    // Where a searched answer came from, after his words (on her screen at once, in the history once the
    // links are looked up).
    const sources = this.grounding && saveSources(sourcesFrom(this.grounding));
    this.grounding = null;
    if (sources) {
      this.send({ type: 'fx', fx: { type: 'media', item: publicItem(sources), text: historyText(sources) } });
      landSources(sources)
        .then((it) => addMediaTurn(it.id, historyText(it), { via: 'voice' }))
        .catch(() => {});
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
    const fx = (effect) => {
      // Code, pictures and graphics he shows join the history when this turn is written down, after her words.
      if (effect?.type === 'media' && effect.item?.id) this.pendingMedia.push(effect);
      this.send({ type: 'fx', fx: effect });
    };
    for (const c of calls) {
      if (c.name === 'think_deeply') {
        this.startThink(c);
        continue;
      }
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
      // Models that wait for every answer (no scheduling) get theirs at once, or they stall.
      if (plainAnswers(config().models.live)) return this.answerExpress(b.express.map((c) => ({ id: c.id, name: c.name })), 'SILENT');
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
        this.answer(this.session, functionResponses);
      } catch (e) {
        log('sendToolResponse failed', e.message);
      }
    });
  }

  // think_deeply runs on its own, outside the turn's batch: the model has already said something like "let me
  // have a proper think" and the conversation goes on. The answer comes back WHEN_IDLE: if she is talking or
  // he is mid-sentence, it waits for a pause, then he says it. If she interrupted (the model cancels the
  // call) or the time runs out, the thinking stops. If Google rotated the connection meanwhile, the call
  // belongs to a closed session, so the answer arrives as a note instead.
  startThink(call) {
    const args = call.args || {};
    const c = config();
    this.send({ type: 'tool', name: call.name, args });
    this.send({ type: 'fx', fx: { type: 'express', mood: 'thinking', action: 'think' } });
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), thinkLimits().timeoutMs + 3000);
    this.thinks.set(call.id, { ctl, timer });
    const session = this.session;
    const t0 = Date.now();
    toolHooks.onCall?.(call.name, args);
    deepThink(args, { mode: 'live', signal: ctl.signal })
      .catch((e) => ({ ok: false, error: clip(e.message, 200) }))
      .then((r) => {
        const live = this.thinks.get(call.id);
        clearTimeout(timer);
        this.thinks.delete(call.id);
        if (!live || this.closed) return; // cancelled, or she hung up
        if (DEBUG) log('debug think done', `${Date.now() - t0}ms`, r.ok ? r.model : r.error || r.note);
        const response = r.ok
          ? { ok: true, answer: r.answer, ...(r.ask_back ? { ask_back: r.ask_back } : {}), note: 'Your answer to what she asked a moment ago. Say it now in your own words, briefly; if she has moved on, mention it only if it still matters.' }
          : { ok: false, note: r.note || 'The deep think did not work out. Give her your honest best answer briefly, and offer to think it over later.' };
        if (session && session === this.session) {
          try {
            this.answer(session, [{ id: call.id, name: call.name, response, scheduling: 'WHEN_IDLE' }]);
            return;
          } catch (e) {
            log('think answer failed', e.message);
          }
        }
        if (r.ok) this.note(`Deep-think note (not words from ${c.herName}): you finished thinking about "${clip(args.question, 200)}". Your answer: ${r.answer}${r.ask_back ? ` Then ask: ${r.ask_back}` : ''} Say it now in your own words, briefly.`);
      });
  }

  stopThink(id) {
    const t = this.thinks.get(id);
    if (!t) return;
    this.thinks.delete(id);
    clearTimeout(t.timer);
    t.ctl.abort();
  }

  // Typed chats slip clearly relevant memories into each turn; a voice chat only has the memories it started
  // with. After each thing she says, the ones that match her words (and that he wasn't given yet) are added
  // as a quiet note, so the rest of the conversation can use names, dates and plans he knows.
  memoryNote(words) {
    if (!this.memSent) this.memSent = new Set(coreFacts(40).map((f) => f.id));
    const session = this.session;
    relevantMemories(words, { limit: 3, exclude: [...this.memSent] })
      .then((list) => {
        if (!list.length || !this.active || session !== this.session) return;
        for (const f of list) this.memSent.add(f.id);
        const c = config();
        const lines = list.map((f) => `- ${f.text}`).join('\n');
        session.sendClientContent({ turns: [{ role: 'user', parts: [{ text: `[Memory note, not words from ${c.herName}; don't reply to it. Things you know that fit what she just said:\n${lines}]` }] }], turnComplete: false });
      })
      .catch((e) => log('memory note failed', e.message));
  }

  // In a long conversation the "right now" in his instructions grows stale (the hour, her calendar, what she
  // is waiting on). Every 15 minutes, after one of his turns, a short update is added to the conversation
  // without asking for a reply (turnComplete: false).
  refreshContext(now = Date.now()) {
    if (!this.active || !this.session || now - this.contextAt < 15 * 60_000 || this.thinks.size) return;
    this.contextAt = now;
    const c = config();
    const lines = situationLines({ now, senses: this.senses }).slice(0, 4);
    try {
      this.session.sendClientContent({ turns: [{ role: 'user', parts: [{ text: `[Context update, not words from ${c.herName}; don't reply to it:\n${lines.join('\n')}]` }] }], turnComplete: false });
    } catch (e) {
      log('context refresh failed', e.message);
    }
  }

  // Sends tool answers; without "scheduling" for live models that refuse it.
  answer(session, functionResponses) {
    if (!session) return;
    const plain = plainAnswers(config().models.live);
    session.sendToolResponse({ functionResponses: plain ? functionResponses.map(({ scheduling, ...r }) => r) : functionResponses });
  }

  answerExpress(list, scheduling) {
    if (!list.length) return;
    try {
      if (DEBUG) log('debug express answer', scheduling, list.length);
      this.answer(this.session, list.map((e) => ({ id: e.id, name: e.name, response: { ok: true }, scheduling })));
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

  drain() {
    if (!this.ready || !this.session) return;
    for (const fn of this.queue.splice(0)) {
      try {
        fn();
      } catch (e) {
        log('live send failed', e.message);
      }
    }
  }

  // She tapped the mic on a pre-warmed session: from now on it is a real conversation.
  start(greet) {
    if (this.active) return;
    this.active = true;
    clearTimeout(this.warmTimer);
    this.greet = greet !== false;
    if (DEBUG) log('debug live start', this.ready ? 'already ready' : 'still connecting', `${Date.now() - this.startedAt}ms after warm-up`);
    if (this.everReady && this.greet && !this.greeted) this.greeting();
  }

  fromClient(data, isBinary) {
    if (this.closed) return;
    if (isBinary) {
      if (!this.ready || !this.session || !this.active) return; // drop audio while (re)connecting or warm
      try {
        this.session.sendRealtimeInput({ audio: { data: Buffer.from(data).toString('base64'), mimeType: 'audio/pcm;rate=16000' } });
      } catch {}
      try {
        this.voiceCheck.push(data);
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
    if (['text', 'photo'].includes(msg.type)) {
      this.start(false);
      const shared = SHARED_ID.exec(String(msg.text || ''));
      if (shared) {
        this.pendingShare = shared[1];
        addTurn('user', shareLabel(shared[1]), { via: 'voice', newTurn: true });
      }
    }
    switch (msg.type) {
      case 'start':
        if (msg.senses) this.senses = cleanSenses(msg.senses);
        // She answered a call he planned (moments.js): the greeting becomes his side of the call.
        if (msg.call && !this.active) this.call = callItem(String(msg.call).slice(0, 40), { answered: true })?.text || 'just to hear your voice';
        if (!this.active) this.greet = msg.greet !== false; // so setDoing knows whether a greeting is coming
        this.setDoing(msg.doing);
        this.start(msg.greet);
        break;
      case 'senses':
        this.senses = cleanSenses(msg.text);
        this.setDoing(msg.doing);
        break;
      case 'text':
        if (!msg.text?.trim()) return;
        // Typed words in a voice chat are not transcribed, so they are written down here.
        this.userTx = `${this.userTx} ${String(msg.text).slice(0, 30_000)}`.trim();
        this.whenReady(() => this.session.sendClientContent({ turns: [{ role: 'user', parts: [{ text: String(msg.text).slice(0, 30_000) }] }], turnComplete: true }));
        break;
      case 'photo': {
        const pics = saveHerPictures(Array.isArray(msg.images) ? msg.images : msg.data ? [{ data: msg.data, mime: msg.mime }] : []);
        if (!pics.length) return;
        this.herMedia.push(...pics.map((p) => p.id));
        const typed = msg.text ? String(msg.text).slice(0, 30_000) : '';
        this.userTx = `${this.userTx} ${typed} ${pics.length > 1 ? `[shared ${pics.length} pictures]` : '[shared a picture]'}`.trim();
        const parts = [];
        pics.forEach((p, i) => {
          if (pics.length > 1) parts.push({ text: `Picture ${i + 1}:` });
          parts.push({ inlineData: { mimeType: p.mime, data: p.data } });
        });
        parts.push({ text: typed || (msg.camera ? '(She is showing you this through her camera.)' : pics.length > 1 ? '(She shared these pictures.)' : '(She shared this picture.)') });
        this.whenReady(() => this.session.sendClientContent({ turns: [{ role: 'user', parts }], turnComplete: true }));
        break;
      }
      case 'doc': {
        // Documents she shared in a voice chat (uploaded first, /api/docs). A live conversation takes text, so a
        // PDF is read into words first (a few seconds).
        const ids = (Array.isArray(msg.ids) ? msg.ids : []).map(String).slice(0, 3);
        const typed = msg.text ? String(msg.text).slice(0, 30_000) : '';
        const papers = ids.map(herDoc).filter(Boolean);
        if (!papers.length) return;
        this.herMedia.push(...papers.map((d) => d.id));
        const word = (d) => (d.kind === 'video' ? 'video' : d.kind === 'audio' ? 'recording' : 'document');
        this.userTx = `${this.userTx} ${typed} ${papers.map((d) => `[shared a ${word(d)}: ${d.name}]`).join(' ')}`.trim();
        Promise.all(papers.map((d) => readDoc(d).catch((e) => (log('document reading failed', clip(e.message, 120)), ''))))
          .then((texts) => {
            // (a recording or video comes as the notes and transcript made while listening to it)
            const parts = papers.map((d, i) => ({ text: texts[i] ? `${word(d) === 'document' ? 'Document' : `${word(d)[0].toUpperCase()}${word(d).slice(1)} (your notes and transcript of it)`} she shared, "${d.name}"${texts[i].length > 60000 ? ' (first part only)' : ''}:\n<<<\n${texts[i].slice(0, 60000)}\n>>>` : `(She shared "${d.name}", but it could not be ${word(d) === 'document' ? 'read' : 'played'}. Tell her.)` }));
            parts.push({ text: typed || `(She shared ${papers.length > 1 ? 'these documents' : 'this document'}. React briefly and ask what she would like to do with it.)` });
            this.whenReady(() => this.session.sendClientContent({ turns: [{ role: 'user', parts }], turnComplete: true }));
          })
          .catch(() => {});
        break;
      }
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
        this.note(String(msg.text || '').slice(0, 1500), { quiet: !!msg.quiet });
        break;
      case 'ping':
        this.send({ type: 'pong' });
        break;
    }
  }

  // A note from the app. A quiet one (she opened or closed an app) only adds to what he knows: the turn is left
  // open, so he does not answer it; it comes along with whatever she says next.
  note(text, { quiet = false } = {}) {
    if (!text) return;
    this.whenReady(() => this.session.sendClientContent({ turns: [{ role: 'user', parts: [{ text: `[${text}]` }] }], turnComplete: !quiet }));
  }

  greeting() {
    this.greeted = true;
    const c = config();
    const h = history();
    const last = h.at(-1);
    let since = 'for the very first time ever';
    if (last) {
      const mins = (Date.now() - Date.parse(last.at)) / 60000;
      since = mins < 10 ? 'again after a short break' : mins < 180 ? `again after about ${Math.round(mins / 10) * 10} minutes` : mins < 60 * 36 ? `again after ${Math.round(mins / 60)} hours` : `again after ${Math.round(mins / 1440)} days`;
    }
    const seen = this.senses ? ` How she seems right now (from the camera, a hint only): ${this.senses}` : '';
    const was = this.doing ? ` ${this.doing}` : '';
    this.doing = '';
    if (this.call) {
      const why = this.call;
      this.call = '';
      return this.note(`App note (not words from ${c.herName}): you rang her phone and she just answered your call. You called because of what you planned: "${why}". Open like a phone call to someone you love ("Hello! It's me."), then bring it up warmly in a sentence or two.${seen}`);
    }
    this.note(`App note (not words from ${c.herName}): she just opened you ${since}. Greet her in one or two short sentences${last ? ', maybe picking up something from before or one thing you meant to do today' : ' and introduce yourself'}.${seen}${was}`);
  }

  // What he was doing on her screen when she started talking (a pastime, from the app). It goes with the greeting;
  // with no greeting coming, it is added quietly (no reply asked for).
  setDoing(d) {
    const line = doingLine(d);
    if (!line) return;
    this.doing = line;
    if (this.greet === false || this.greeted) {
      this.doing = '';
      this.note(`Context update, not words from ${config().herName}; don't reply to it: ${line}`, { quiet: true });
    }
  }

  shutdown() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.setupTimer);
    clearTimeout(this.warmTimer);
    sessions.delete(this);
    this.flushTurn();
    try {
      this.session?.close();
    } catch {}
    for (const id of [...this.thinks.keys()]) this.stopThink(id);
    const turns = this.turns;
    if (turns.length >= 4) writeDiaryEntry(turns).catch((e) => log('diary failed', e.message));
    // Anything she is waiting on ("my interview is Thursday") becomes a follow-up he asks about later, and
    // he looks back on the conversation (life map, self-review: reflect.js).
    if (turns.some((t) => t.role === 'user')) conversationEnded().catch((e) => log('conversation end failed', clip(e.message, 120)));
  }
}
