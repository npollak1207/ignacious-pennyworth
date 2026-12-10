// Runs on the audio thread: turns the microphone into 16 kHz, 16-bit PCM chunks (40 ms each) for the
// Live API, and reports a loudness level for the bear's ears.
class MicCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.target = 16000;
    this.step = sampleRate / this.target;
    this.pos = 0;
    this.acc = 0;
    this.cnt = 0;
    this.out = new Int16Array(640);
    this.n = 0;
    this.sq = 0;
    this.sqN = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      const x = ch[i];
      this.sq += x * x;
      this.sqN++;
      this.acc += x;
      this.cnt++;
      this.pos += 1;
      if (this.pos >= this.step) {
        this.pos -= this.step;
        const s = this.acc / this.cnt;
        this.acc = 0;
        this.cnt = 0;
        this.out[this.n++] = Math.max(-32768, Math.min(32767, Math.round(s * 32767)));
        if (this.n === this.out.length) {
          const level = Math.sqrt(this.sq / Math.max(1, this.sqN));
          this.sq = 0;
          this.sqN = 0;
          this.port.postMessage({ pcm: this.out.buffer.slice(0), level });
          this.n = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('mic-capture', MicCapture);
