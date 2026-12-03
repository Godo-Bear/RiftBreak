/**
 * Procedurally synthesised sound effects (WebAudio). No sample files are
 * required; every sound is generated from oscillators and filtered noise.
 */
export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  volume = 0.6;

  /** Must be called from a user gesture (browser autoplay rules). */
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(this.ctx.destination);
    const len = this.ctx.sampleRate * 0.5;
    this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }

  setVolume(v: number) { this.volume = v; if (this.master) this.master.gain.value = v; }

  private out(gain: number, pan = 0): GainNode | null {
    if (!this.ctx || !this.master) return null;
    const g = this.ctx.createGain(); g.gain.value = gain;
    if (pan !== 0 && this.ctx.createStereoPanner) {
      const p = this.ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, pan));
      g.connect(p); p.connect(this.master);
    } else g.connect(this.master);
    return g;
  }

  private noise(dur: number, freq: number, q: number, gain: number, pan = 0, type: BiquadFilterType = 'bandpass') {
    const ctx = this.ctx; const o = this.out(gain, pan);
    if (!ctx || !o || !this.noiseBuf) return;
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const env = ctx.createGain(); const t = ctx.currentTime;
    env.gain.setValueAtTime(1, t); env.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f); f.connect(env); env.connect(o);
    src.start(t); src.stop(t + dur + 0.02);
  }

  private tone(type: OscillatorType, f0: number, f1: number, dur: number, gain: number, pan = 0) {
    const ctx = this.ctx; const o = this.out(gain, pan);
    if (!ctx || !o) return;
    const osc = ctx.createOscillator(); osc.type = type;
    const t = ctx.currentTime;
    osc.frequency.setValueAtTime(f0, t); osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const env = ctx.createGain(); env.gain.setValueAtTime(1, t); env.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(env); env.connect(o);
    osc.start(t); osc.stop(t + dur + 0.02);
  }

  /** dist in metres attenuates; pan -1..1 */
  shot(own: boolean, dist = 0, pan = 0, weapon = 'vk7') {
    const att = own ? 0.55 : Math.max(0.03, 0.4 / (1 + dist * 0.12));
    if (weapon === 'knife') { this.noise(0.12, 5000, 2.5, att * 0.5, pan); return; }
    // per-weapon character: [noise dur, noise freq, body pitch, body level]
    const v: Record<string, [number, number, number, number]> = {
      vk7: [0.09, 1800, 260, 0.35], rk9: [0.06, 2600, 340, 0.25], ls3: [0.22, 1100, 170, 0.5], bv12: [0.2, 700, 120, 0.6],
      bx3: [0.08, 2100, 300, 0.3], hx2: [0.11, 1400, 200, 0.4], p4: [0.07, 2400, 420, 0.3],
    };
    const [nd, nf, bp, bl] = v[weapon] ?? v.vk7;
    this.noise(nd, nf, 0.8, att, pan);
    this.tone('square', bp, 70, nd * 0.9, att * bl, pan);
    this.tone('sine', 1400, 300, 0.05, att * 0.2, pan);
  }
  swap() { this.noise(0.04, 3000, 3, 0.1); setTimeout(() => this.tone('square', 500, 700, 0.04, 0.05), 120); }
  ability(kind: 'dash' | 'mend' | 'shroud', dist = 0, pan = 0) {
    const a = Math.max(0.05, 0.45 / (1 + dist * 0.08));
    if (kind === 'dash') this.noise(0.25, 1500, 0.6, a * 0.5, pan);
    else if (kind === 'mend') { this.tone('sine', 520, 780, 0.3, a * 0.4, pan); setTimeout(() => this.tone('sine', 780, 1040, 0.3, a * 0.3, pan), 120); }
    else this.tone('triangle', 1600, 300, 0.5, a * 0.25, pan);
  }
  hit(head: boolean) { this.tone('triangle', head ? 1900 : 1300, head ? 1500 : 1000, 0.06, 0.18); }
  kill() { this.tone('sine', 880, 1320, 0.12, 0.2); setTimeout(() => this.tone('sine', 1320, 1760, 0.12, 0.18), 70); }
  hurt() { this.noise(0.12, 300, 1.2, 0.3, 0, 'lowpass'); }
  reload() { this.noise(0.05, 2500, 3, 0.15); setTimeout(() => this.noise(0.06, 1800, 3, 0.18), 650); setTimeout(() => this.tone('square', 600, 900, 0.05, 0.08), 1500); }
  cast(kind: 'volt' | 'gravity' | 'storm' | 'mine', dist = 0, pan = 0) {
    const a = Math.max(0.05, 0.45 / (1 + dist * 0.08));
    if (kind === 'volt') { this.tone('sawtooth', 1200, 2400, 0.15, a * 0.3, pan); this.noise(0.2, 4000, 2, a * 0.3, pan); }
    else if (kind === 'gravity') { this.tone('sine', 220, 70, 0.35, a * 0.6, pan); }
    else if (kind === 'mine') { this.tone('square', 700, 500, 0.06, a * 0.2, pan); }
    else { this.tone('sawtooth', 150, 600, 0.4, a * 0.3, pan); this.tone('sine', 90, 50, 0.5, a * 0.5, pan); }
  }
  burst(kind: 'volt' | 'gravity' | 'storm' | 'mine', dist = 0, pan = 0) {
    const a = Math.max(0.04, 0.6 / (1 + dist * 0.08));
    if (kind === 'volt') { this.noise(0.25, 3000, 1, a * 0.6, pan); this.tone('square', 900, 120, 0.2, a * 0.2, pan); }
    else if (kind === 'gravity') { this.tone('sine', 60, 30, 0.8, a, pan); this.noise(0.5, 200, 0.7, a * 0.5, pan, 'lowpass'); }
    else if (kind === 'mine') { this.noise(0.6, 900, 0.6, a, pan, 'lowpass'); this.tone('sine', 80, 30, 0.6, a * 0.8, pan); }
    else { this.tone('sine', 50, 35, 1.2, a, pan); this.noise(0.8, 1200, 0.5, a * 0.4, pan); }
  }
  zap(dist = 0, pan = 0) { this.noise(0.1, 5000, 1.5, Math.max(0.03, 0.3 / (1 + dist * 0.1)), pan); }
  ui() { this.tone('sine', 900, 1200, 0.05, 0.08); }
  denied() { this.tone('square', 220, 160, 0.12, 0.1); }
}
