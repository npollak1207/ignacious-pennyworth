// Taps the microphone for the wake-word listener: low-passes, resamples to 16 kHz and posts 10 ms chunks.
class WakeTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.a = Math.min(1, 1.6 / this.ratio); // one-pole low-pass, roughly at the new Nyquist
    this.y = 0;
    this.prev = 0;
    this.t = 0;
    this.buf = new Float32Array(160);
    this.n = 0;
  }
  process(inputs) {
    const x = inputs[0]?.[0];
    if (!x) return true;
    let prev = this.prev;
    for (let i = 0; i < x.length; i++) {
      this.y += this.a * (x[i] - this.y);
      const cur = this.y;
      while (this.t <= 1) {
        this.buf[this.n++] = prev + (cur - prev) * this.t;
        if (this.n === 160) {
          this.port.postMessage(this.buf.slice());
          this.n = 0;
        }
        this.t += this.ratio;
      }
      this.t -= 1;
      prev = cur;
    }
    this.prev = prev;
    return true;
  }
}
registerProcessor('wake-tap', WakeTap);
