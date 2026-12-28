class SoundEngine {
  private ctx: AudioContext | null = null;
  private soundEnabled = true;
  private crowdEnabled = true;
  private crowdVolume = 0.55;
  private paEnabled = true;
  private paVolume = 0.45;
  private duckFactor = 1.0;
  private crowdGain: GainNode | null = null;
  private crowdSource: AudioBufferSourceNode | null = null;
  private crowdRunning = false;

  private getTargetCrowdLevel(): number {
    if (!this.crowdEnabled) return 0;
    return 0.055 * this.crowdVolume * this.duckFactor;
  }

  public configure(
    soundEnabled: boolean,
    crowdEnabled: boolean,
    opts?: { crowdVolume?: number; paEnabled?: boolean; paVolume?: number }
  ) {
    this.soundEnabled = soundEnabled;
    this.crowdEnabled = crowdEnabled;
    if (opts?.crowdVolume !== undefined) {
      this.crowdVolume = Math.max(0, Math.min(1, opts.crowdVolume));
    }
    if (opts?.paEnabled !== undefined) {
      this.paEnabled = opts.paEnabled;
    }
    if (opts?.paVolume !== undefined) {
      this.paVolume = Math.max(0, Math.min(1, opts.paVolume));
    }
    if (this.crowdGain && this.ctx && this.crowdRunning) {
      this.crowdGain.gain.setTargetAtTime(this.getTargetCrowdLevel(), this.ctx.currentTime, 0.2);
    }
  }

  public setAmbienceDuck(ducked: boolean) {
    this.duckFactor = ducked ? 0.52 : 1.0;
    if (this.crowdGain && this.ctx && this.crowdRunning) {
      this.crowdGain.gain.setTargetAtTime(this.getTargetCrowdLevel(), this.ctx.currentTime, 0.22);
    }
  }

  public getAudioContext(): AudioContext | null {
    try {
      if (!this.ctx && typeof window !== 'undefined') {
        const AC =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AC) {
          this.ctx = new AC();
        }
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    } catch {
      this.ctx = null;
      return null;
    }
  }

  private ensureContext(): AudioContext | null {
    if (!this.soundEnabled && !this.crowdEnabled && !this.paEnabled) return null;
    return this.getAudioContext();
  }

  public startAmbientCrowd() {
    if (!this.crowdEnabled || this.crowdRunning) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const bufferSize = ctx.sampleRate * 2;
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const output = noiseBuffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      output[i] = (lastOut + 0.02 * white) / 1.02;
      lastOut = output[i];
      output[i] *= 2.4;
    }

    const whiteNoise = ctx.createBufferSource();
    whiteNoise.buffer = noiseBuffer;
    whiteNoise.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 520;
    filter.Q.value = 0.7;

    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(this.getTargetCrowdLevel(), ctx.currentTime, 0.55);

    whiteNoise.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    whiteNoise.start();

    this.crowdSource = whiteNoise;
    this.crowdGain = gain;
    this.crowdRunning = true;
  }

  public stopAmbientCrowd() {
    if (this.crowdGain && this.ctx) {
      this.crowdGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.15);
    }
    if (this.crowdSource) {
      try {
        this.crowdSource.stop();
        this.crowdSource.disconnect();
      } catch {
        // Ignore if already stopped
      }
      this.crowdSource = null;
    }
    this.crowdGain = null;
    this.crowdRunning = false;
  }

  public playBroadcastCrowdSwell(intensity: 'opening' | 'walkout' | 'toss' | 'intro' | 'start') {
    if (!this.crowdEnabled || this.crowdVolume <= 0.01) return;
    const ctx = this.getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const dur = intensity === 'walkout' || intensity === 'start' ? 2.4 : intensity === 'opening' ? 2.1 : 1.5;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const rise = Math.min(1, t / 0.28);
      const fall = Math.pow(1 - t, 1.15);
      d[i] = (Math.random() * 2 - 1) * rise * fall;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    const baseFreq = intensity === 'toss' ? 480 : intensity === 'walkout' ? 760 : intensity === 'start' ? 920 : 620;
    filter.frequency.setValueAtTime(baseFreq, now);
    filter.frequency.exponentialRampToValueAtTime(baseFreq * 1.45, now + dur * 0.48);
    filter.frequency.exponentialRampToValueAtTime(baseFreq * 0.85, now + dur);
    filter.Q.value = 0.85;
    const gain = ctx.createGain();
    const peak =
      (intensity === 'walkout' || intensity === 'start' ? 0.16 : intensity === 'opening' ? 0.12 : 0.085) *
      this.crowdVolume *
      this.duckFactor;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + dur * 0.25);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
  }

  public playPaChime(variant: 'welcome' | 'announce' | 'start' = 'announce') {
    if (!this.paEnabled || this.paVolume <= 0.01) return;
    const ctx = this.getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes =
      variant === 'welcome'
        ? [523.25, 659.25, 783.99]
        : variant === 'start'
          ? [659.25, 783.99, 1046.5]
          : [587.33, 880];
    const level = 0.075 * this.paVolume;
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const filt = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.13);
      filt.type = 'bandpass';
      filt.frequency.value = freq * 1.15;
      filt.Q.value = 1.6;
      gain.gain.setValueAtTime(0.001, now + i * 0.13);
      gain.gain.linearRampToValueAtTime(level, now + i * 0.13 + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.13 + 0.65);
      osc.connect(filt);
      filt.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.13);
      osc.stop(now + i * 0.13 + 0.68);
    });
  }

  public playClick() {
    if (!this.soundEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(540, now);
    osc.frequency.exponentialRampToValueAtTime(220, now + 0.055);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  public playWhoosh() {
    if (!this.soundEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const len = Math.floor(ctx.sampleRate * 0.18);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      d[i] = (Math.random() * 2 - 1) * Math.sin((i / len) * Math.PI);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(320, now);
    filter.frequency.exponentialRampToValueAtTime(1250, now + 0.12);
    filter.Q.value = 1.6;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
  }

  public playBounce() {
    if (!this.soundEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(170, now);
    osc.frequency.exponentialRampToValueAtTime(62, now + 0.09);
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  public playBatCrack(quality: 'perfect' | 'good' | 'edge' | 'lofted') {
    if (!this.soundEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Woody body resonance
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = quality === 'edge' ? 'sawtooth' : 'triangle';
    const baseFreq = quality === 'lofted' ? 290 : quality === 'perfect' ? 360 : quality === 'edge' ? 620 : 250;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.34, now + (quality === 'lofted' ? 0.14 : 0.095));
    oscGain.gain.setValueAtTime(quality === 'perfect' || quality === 'lofted' ? 0.34 : quality === 'edge' ? 0.15 : 0.24, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + (quality === 'lofted' ? 0.16 : 0.11));
    osc.connect(oscGain);
    oscGain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.17);

    // Sharp willow crack transient
    const len = Math.floor(ctx.sampleRate * 0.06);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.011));
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    const filt = ctx.createBiquadFilter();
    filt.type = 'highpass';
    filt.frequency.value = quality === 'edge' ? 1800 : 950;
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(quality === 'perfect' || quality === 'lofted' ? 0.32 : 0.18, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    noise.connect(filt);
    filt.connect(nGain);
    nGain.connect(ctx.destination);
    noise.start(now);
  }

  public playBowled() {
    if (!this.soundEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    // Wooden stump rattle burst
    [0, 0.04, 0.09, 0.15].forEach((offset, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(420 - idx * 55 + Math.random() * 40, now + offset);
      osc.frequency.exponentialRampToValueAtTime(140, now + offset + 0.055);
      gain.gain.setValueAtTime(0.16 / (idx * 0.4 + 1), now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.06);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.07);
    });
  }

  public playCrowdCheer(intensity: 'four' | 'six' | 'wicket' | 'win') {
    if (!this.crowdEnabled && !this.soundEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const dur = intensity === 'six' || intensity === 'win' ? 1.8 : 1.25;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const env = Math.sin(Math.min(1, t * 5) * Math.PI * 0.5) * Math.pow(1 - t, 1.3);
      d[i] = (Math.random() * 2 - 1) * env;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(intensity === 'wicket' ? 420 : 880, now);
    filter.frequency.exponentialRampToValueAtTime(intensity === 'six' || intensity === 'win' ? 1450 : 620, now + dur * 0.5);
    filter.Q.value = 0.85;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(intensity === 'six' || intensity === 'win' ? 0.22 : 0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);

    if (intensity === 'win' || intensity === 'six') {
      this.playFanfare(intensity === 'win' ? [523.25, 659.25, 783.99, 1046.5] : [440, 554.37, 659.25]);
    }
  }

  public playReleaseChime() {
    if (!this.soundEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(740, now);
    osc.frequency.exponentialRampToValueAtTime(980, now + 0.08);
    gain.gain.setValueAtTime(0.09, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  public playFootstep(intensity = 1) {
    if (!this.soundEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115 + Math.random() * 20, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.065);
    gain.gain.setValueAtTime(0.06 * intensity, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.075);
  }

  public playCalibLock() {
    this.playFanfare([587.33, 880, 1174.66]);
  }

  private playFanfare(notes: number[]) {
    if (!this.soundEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.09);
      gain.gain.setValueAtTime(0.08, now + i * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.09 + 0.42);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.09);
      osc.stop(now + i * 0.09 + 0.45);
    });
  }
}

export const soundEngine = new SoundEngine();
