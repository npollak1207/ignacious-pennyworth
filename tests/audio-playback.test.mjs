// Client Web Audio barge-in gain ramp-down & queue cleanup, plus warm TTS/live voice style instructions.
import http from 'node:http';
import { isolate, load, QUIET_CONFIG } from './helpers/env.mjs';
import { startServer, PASSPHRASE } from './helpers/server.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Audio } from '../public/js/audio.js';

function makeFakeAudioContext() {
  let time = 10;
  const createdGains = [];
  const createdSources = [];
  const makeParam = (init) => {
    const ops = [];
    return {
      value: init,
      ops,
      cancelScheduledValues(t) {
        ops.push(['cancel', t]);
      },
      setValueAtTime(v, t) {
        this.value = v;
        ops.push(['set', v, t]);
      },
      linearRampToValueAtTime(v, t) {
        this.value = v;
        ops.push(['ramp', v, t]);
      },
    };
  };
  const makeNode = (extra = {}) => ({
    connectedTo: [],
    disconnected: false,
    connect(dest) {
      this.connectedTo.push(dest);
      return dest;
    },
    disconnect() {
      this.disconnected = true;
    },
    ...extra,
  });
  const ctx = {
    state: 'running',
    sampleRate: 24000,
    get currentTime() {
      return time;
    },
    set currentTime(v) {
      time = v;
    },
    destination: makeNode({ kind: 'dest' }),
    resume: async () => {},
    createGain() {
      const g = makeNode({ kind: 'gain', gain: makeParam(1) });
      createdGains.push(g);
      return g;
    },
    createBiquadFilter() {
      return makeNode({ kind: 'filter', frequency: { value: 0 }, Q: { value: 0 }, gain: { value: 0 } });
    },
    createDynamicsCompressor() {
      return makeNode({ kind: 'comp', threshold: { value: 0 }, knee: { value: 0 }, ratio: { value: 0 }, attack: { value: 0 }, release: { value: 0 } });
    },
    createWaveShaper() {
      return makeNode({ kind: 'shaper', curve: null });
    },
    createAnalyser() {
      return makeNode({ kind: 'analyser', fftSize: 1024, frequencyBinCount: 512, smoothingTimeConstant: 0.35, minDecibels: -100, maxDecibels: -30 });
    },
    createBuffer(channels, length, sampleRate) {
      const data = new Float32Array(length);
      return { channels, length, sampleRate, duration: length / sampleRate, getChannelData: () => data };
    },
    createBufferSource() {
      const s = makeNode({
        kind: 'source',
        buffer: null,
        startedAt: null,
        stoppedAt: null,
        onended: null,
        start(t = 0) {
          this.startedAt = t;
        },
        stop(t) {
          this.stoppedAt = t === undefined ? 'now' : t;
        },
      });
      createdSources.push(s);
      return s;
    },
  };
  return { ctx, createdGains, createdSources };
}

test('stopPlayback ramps playback gain down over ~40ms before stopping active sources and cleans up queue', async () => {
  const { ctx, createdGains, createdSources } = makeFakeAudioContext();
  const prevWin = globalThis.window;
  globalThis.window = {
    AudioContext: function () {
      return ctx;
    },
  };
  try {
    const audio = new Audio();
    await audio.ensure();
    // Queue 3 chunks: chunk 0 starts at 10.06 (0.03s), chunk 1 at 10.09 (0.03s), chunk 2 at 10.12 (0.2s)
    audio.playPCM(new Int16Array(720).buffer, 24000);
    audio.playPCM(new Int16Array(720).buffer, 24000);
    audio.playPCM(new Int16Array(4800).buffer, 24000);
    assert.equal(audio.sources.size, 3);
    assert.equal(audio.playing, true);
    assert.equal(createdGains.length, 3, 'master out gain + voiceChain makeup gain + active playback queue gain');
    const firstPlayGain = createdGains[2];

    // Barge-in right at t = 10.07 (chunk 0 playing, chunk 1 starts within 40ms, chunk 2 starts after stopAt 10.115)
    ctx.currentTime = 10.07;
    audio.stopPlayback();

    assert.equal(audio.sources.size, 0, 'queue cleared immediately');
    assert.equal(audio.playing, false, 'playing flag drops immediately');
    assert.equal(audio.remaining, 0, 'remaining drops immediately');
    assert.deepEqual(firstPlayGain.gain.ops, [
      ['cancel', 10.07],
      ['set', 1, 10.07],
      ['ramp', 0, 10.07 + 0.04],
    ]);
    // Sources playing or starting inside the 40ms ramp stop gently after the ramp; far-future queued sources stop at once
    assert.equal(createdSources[0].stoppedAt, 10.07 + 0.045);
    assert.equal(createdSources[1].stoppedAt, 10.07 + 0.045);
    assert.equal(createdSources[2].stoppedAt, 'now');

    // New audio scheduled immediately after barge-in gets a fresh gain node at 1.0, unaffected by the fading node
    audio.playPCM(new Int16Array(480).buffer, 24000);
    assert.equal(createdGains.length, 4);
    assert.equal(createdGains[3].gain.value, 1);
    assert.equal(audio.sources.size, 1);

    // Wait for the fade cleanup timer to run and disconnect the old gain node and sources
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(firstPlayGain.disconnected, true, 'fading gain node disconnected after ramp');
    assert.equal(createdSources[0].disconnected, true);
    assert.equal(createdSources[1].disconnected, true);
    assert.equal(createdGains[3].disconnected, false, 'new playback gain stays connected');
    assert.equal(audio.fading.size, 0, 'fading registry cleared after cleanup');
  } finally {
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
  }
});

test('stopPlayback is safe when called twice or when nothing is queued', async () => {
  const { ctx } = makeFakeAudioContext();
  const prevWin = globalThis.window;
  globalThis.window = {
    AudioContext: function () {
      return ctx;
    },
  };
  try {
    const audio = new Audio();
    audio.stopPlayback(); // before ensure()
    await audio.ensure();
    audio.stopPlayback(); // empty queue
    audio.playPCM(new Int16Array(480).buffer, 24000);
    audio.stopPlayback();
    audio.stopPlayback(); // rapid second call
    assert.equal(audio.sources.size, 0);
    assert.equal(audio.playing, false);
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(audio.fading.size, 0);
  } finally {
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
  }
});

test('TTS and live voice style instructions guide warm, unhurried teddy-bear phrasing with natural pauses', async () => {
  isolate('tts-style', { config: QUIET_CONFIG });
  const gemini = await load('server/gemini.js');
  const live = await load('server/live.js');

  const p = gemini.speechPrompt('Oh, hello there. Come sit down for a minute.', { accent: 'en-GB', bearName: 'Ignacious' }, { tone: 'love', her: 'Long day today.' });
  assert.match(p, /teddy bear/i);
  assert.match(p, /unhurried/i);
  assert.match(p, /breath pauses/i);
  assert.match(p, /never clipped/i);
  assert.match(p, /Feeling: soft, tender and deeply fond\./);
  assert.match(live.LIVE_VOICE_STYLE, /warm, soft, unhurried teddy-bear phrasing/);
  assert.match(live.LIVE_VOICE_STYLE, /natural breath pauses/);
});

test('/api/tts/stream sends teddy-bear style prompt and inserts a natural breath pause between multi-piece chunks', async () => {
  const prompts = [];
  const samplePcm = Buffer.from([10, 0, 20, 0, 30, 0, 40, 0]);
  const gemSrv = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    // (only his voice: anything else the test server asks the fake Google for on a busy machine is not a piece)
    if (body?.generationConfig?.speechConfig) prompts.push(body?.contents?.[0]?.parts?.[0]?.text || '');
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const event = {
      candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: samplePcm.toString('base64') } }] } }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
    };
    res.write(`data: ${JSON.stringify(event)}\n\n`);
    res.end();
  });
  await new Promise((r) => gemSrv.listen(0, '127.0.0.1', r));
  const gemPort = gemSrv.address().port;

  const srv = await startServer({
    seed: { config: { ...QUIET_CONFIG, budget: { dailyUsd: 1, perBuildUsd: 0.05 } } },
    env: { GEMINI_BASE_URL: `http://127.0.0.1:${gemPort}` },
  });
  try {
    const login = await srv.request('/api/login', { method: 'POST', body: { passphrase: PASSPHRASE } });
    const cookie = login.headers['set-cookie'][0].split(';')[0];

    const longText = Array.from({ length: 20 }, (_, i) => `Sentence ${i + 1} settles gently by the fireside with a quiet cup of tea.`).join(' ');
    const r = await fetch(`http://127.0.0.1:${srv.port}/api/tts/stream`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ text: longText, tone: 'love' }),
    });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('x-audio-rate'), '24000');
    const pcm = Buffer.from(await r.arrayBuffer());
    // (the same piece asked for twice, e.g. a request tried again, is still one piece)
    assert.equal(new Set(prompts).size, 2, 'long reply splits into 2 TTS pieces at SPEECH_PIECE=1100');
    assert.match(prompts[0], /never clipped, brisk or like an assistant/);
    const gapBytes = Math.round(24000 * 0.2) * 2;
    assert.equal(pcm.length, samplePcm.length * 2 + gapBytes, 'includes 200ms zero-PCM breath pause between pieces');
    assert.ok(pcm.subarray(samplePcm.length, samplePcm.length + gapBytes).every((b) => b === 0), 'breath gap is clean silence');
  } finally {
    await srv.stop();
    gemSrv.closeAllConnections();
    await new Promise((r) => gemSrv.close(r));
  }
});
