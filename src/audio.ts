/** All sound is synthesised, so there is nothing to download. */
export class Sound {
  private ctx: AudioContext | null = null; private out!: GainNode; private eng: OscillatorNode[] = []; private eg!: GainNode; private lp!: BiquadFilterNode; private sk!: GainNode; private sir!: GainNode; private so!: OscillatorNode; muted = false;
  start() {
    if (this.ctx) { this.ctx.resume(); return; } try { this.ctx = new AudioContext(); } catch { return; } const c = this.ctx; this.out = c.createGain(); this.out.gain.value = this.muted ? 0 : .5; this.out.connect(c.destination);
    this.lp = c.createBiquadFilter(); this.lp.type = "lowpass"; this.lp.frequency.value = 500; this.eg = c.createGain(); this.eg.gain.value = 0; this.lp.connect(this.eg).connect(this.out);
    for (const [t, d] of [["sawtooth", 0], ["square", -8], ["sawtooth", 7]] as [OscillatorType, number][]) { const o = c.createOscillator(); o.type = t; o.detune.value = d; o.connect(this.lp); o.start(); this.eng.push(o); }
    const n = c.createBufferSource(); n.buffer = this.noise(1); n.loop = true; const bp = c.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 1500; bp.Q.value = 2; this.sk = c.createGain(); this.sk.gain.value = 0; n.connect(bp).connect(this.sk).connect(this.out); n.start();
    this.so = c.createOscillator(); this.so.type = "triangle"; this.sir = c.createGain(); this.sir.gain.value = 0; this.so.connect(this.sir).connect(this.out); this.so.start();
  }
  private noise(sec: number) { const c = this.ctx!, b = c.createBuffer(1, c.sampleRate * sec, c.sampleRate), d = b.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; return b; }
  mute(m: boolean) { this.muted = m; if (this.ctx) this.out.gain.setTargetAtTime(m ? 0 : .5, this.ctx.currentTime, .03); }
  quiet() { if (this.ctx) for (const g of [this.eg, this.sk, this.sir]) g.gain.setTargetAtTime(0, this.ctx.currentTime, .1); }
  tick(speed: number, throttle: number, slip: number, cop: number, t: number) {
    if (!this.ctx) return; const c = this.ctx.currentTime, v = Math.abs(speed), gear = Math.min(4, Math.floor(v / 9)), rev = 48 + ((v - gear * 9) / 9) * 62 + gear * 6 + throttle * 8;
    this.eng.forEach((o, i) => o.frequency.setTargetAtTime(rev * (i === 1 ? .5 : 1), c, .05)); this.lp.frequency.setTargetAtTime(260 + throttle * 520 + v * 12, c, .06); this.eg.gain.setTargetAtTime(.07 + throttle * .07, c, .06); this.sk.gain.setTargetAtTime(Math.min(.22, Math.max(0, slip - 2.2) * .05), c, .04);
    this.sir.gain.setTargetAtTime(cop < 250 ? .13 * (1 - cop / 250) ** 1.5 : 0, c, .1); this.so.frequency.setTargetAtTime(620 + 260 * (.5 + .5 * Math.sin(t * 1.9)), c, .05);
  }
  play(k: string) {
    if (!this.ctx) return; const c = this.ctx, t = c.currentTime; const tone = (f: number, at: number, d: number, g = .2, ty: OscillatorType = "sine") => { const o = c.createOscillator(), a = c.createGain(); o.type = ty; o.frequency.value = f; a.gain.setValueAtTime(0, t + at); a.gain.linearRampToValueAtTime(g, t + at + .01); a.gain.exponentialRampToValueAtTime(.001, t + at + d); o.connect(a).connect(this.out); o.start(t + at); o.stop(t + at + d + .02); };
    const thud = (g: number, f: number) => { const n = c.createBufferSource(), a = c.createGain(), l = c.createBiquadFilter(); n.buffer = this.noise(.4); l.type = "lowpass"; l.frequency.value = f; a.gain.setValueAtTime(g, t); a.gain.exponentialRampToValueAtTime(.001, t + .38); n.connect(l).connect(a).connect(this.out); n.start(); tone(70, 0, .2, g * .8); };
    if (k === "bump") thud(.35, 700); else if (k === "crash") thud(.8, 1600); else if (k === "door") { thud(.25, 380); tone(784, .15, .25, .12); tone(1047, .28, .35, .12); }
    else if (k === "cash") [1319, 1568, 2093].forEach((f, i) => tone(f, i * .08, .35, .13)); else if (k === "win") [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, i * .12, .6, .17, "triangle")); else if (k === "lose" || k === "bust") [440, 370, 294].forEach((f, i) => tone(f, i * .2, .5, .17, "triangle"));
  }
}
