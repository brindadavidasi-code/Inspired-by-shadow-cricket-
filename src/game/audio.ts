class SoundEngine {
  private ctx: AudioContext | null = null;
  private soundEnabled = true;
  private crowdEnabled = true;
  private crowdVolume = 0.55;
  private paEnabled = true;
  private paVolume = 0.45;
  private duckFactor = 1.0;
  private crowdBus: DynamicsCompressorNode | null = null;
  private crowdNodes: AudioNode[] = [];
  private crowdGain: GainNode | null = null;
  private crowdSource: AudioBufferSourceNode | null = null;
  private crowdFilterLfo: OscillatorNode | null = null;
  private crowdGainLfo: OscillatorNode | null = null;
  private crowdRunning = false;
  private cheerBoost = 1.0;
  private cheerBoostTimer: number | null = null;
  private cachedBufferCtx: AudioContext | null = null;
  private whooshBuffer: AudioBuffer | null = null;
  private batCrackBuffers = new Map<'perfect' | 'good' | 'edge' | 'lofted', AudioBuffer>();
  private crowdCheerBuffers = new Map<
    'four' | 'six' | 'wicket' | 'win',
    { roarBuf: AudioBuffer; clapBuf: AudioBuffer }
  >();
  private prewarmScheduled = false;

  private ensureBufferCache(ctx: AudioContext) {
    if (this.cachedBufferCtx !== ctx) {
      this.cachedBufferCtx = ctx;
      this.whooshBuffer = null;
      this.batCrackBuffers.clear();
      this.crowdCheerBuffers.clear();
      this.prewarmScheduled = false;
    }
  }

  private getWhooshBuffer(ctx: AudioContext): AudioBuffer {
    this.ensureBufferCache(ctx);
    if (this.whooshBuffer) return this.whooshBuffer;
    const len = Math.floor(ctx.sampleRate * 0.18);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      d[i] = (Math.random() * 2 - 1) * Math.sin((i / len) * Math.PI);
    }
    this.whooshBuffer = buf;
    return buf;
  }

  private getBatCrackBuffer(
    ctx: AudioContext,
    quality: 'perfect' | 'good' | 'edge' | 'lofted'
  ): AudioBuffer {
    this.ensureBufferCache(ctx);
    const cached = this.batCrackBuffers.get(quality);
    if (cached) return cached;
    const len = Math.floor(ctx.sampleRate * 0.06);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    const decay = ctx.sampleRate * (quality === 'edge' ? 0.008 : 0.011);
    for (let i = 0; i < len; i++) {
      d[i] = (Math.random() * 2 - 1) * Math.exp(-i / decay);
    }
    this.batCrackBuffers.set(quality, buf);
    return buf;
  }

  private getCrowdCheerBuffers(
    ctx: AudioContext,
    intensity: 'four' | 'six' | 'wicket' | 'win'
  ): { roarBuf: AudioBuffer; clapBuf: AudioBuffer } {
    this.ensureBufferCache(ctx);
    const cached = this.crowdCheerBuffers.get(intensity);
    if (cached) return cached;

    const isBig = intensity === 'six' || intensity === 'win';
    const dur = intensity === 'win' ? 4.6 : intensity === 'six' ? 3.6 : intensity === 'wicket' ? 2.9 : 2.7;
    const len = Math.floor(ctx.sampleRate * dur);
    const roarBuf = ctx.createBuffer(2, len, ctx.sampleRate);
    const clapBuf = ctx.createBuffer(2, len, ctx.sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const r = roarBuf.getChannelData(ch);
      const c = clapBuf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0;
      let clapEnv = 0;
      const attack = intensity === 'wicket' ? 0.06 : 0.14;
      const tailExp = intensity === 'win' ? 0.95 : intensity === 'six' ? 1.15 : 1.25;
      const surgeFreqA = Math.PI * (isBig ? 7.5 : 5.5);
      const surgeFreqB = Math.PI * 13;
      const phaseA = ch * 1.3;
      const phaseB = ch * 2.1;
      const clapProb = isBig ? 0.0042 : 0.0028;

      for (let i = 0; i < len; i++) {
        const t = i / len;
        const rise = Math.pow(Math.min(1, t / attack), 0.7);
        const fall = Math.pow(Math.max(0, 1 - t), tailExp);
        const surge = 0.84 + 0.14 * Math.sin(t * surgeFreqA + phaseA) + 0.08 * Math.sin(t * surgeFreqB + phaseB);

        const w = Math.random() * 2 - 1;
        b0 = 0.996 * b0 + w * 0.058;
        b1 = 0.972 * b1 + w * 0.105;
        b2 = 0.85 * b2 + w * 0.17;
        r[i] = (b0 + b1 + b2 + w * 0.22) * rise * fall * surge * 1.45;

        if (Math.random() < clapProb) {
          clapEnv = Math.min(1.0, clapEnv + 0.55 + Math.random() * 0.45);
        }
        clapEnv *= 0.9972;
        const clapFade = Math.min(1, t / 0.12) * Math.pow(Math.max(0, 1 - t), 0.9);
        c[i] = w * (0.28 + clapEnv * 1.35) * clapFade;
      }
    }

    const pair = { roarBuf, clapBuf };
    this.crowdCheerBuffers.set(intensity, pair);
    return pair;
  }

  /**
   * Lazily pre-synthesizes shot & crowd audio buffers during idle time so the first
   * boundary or wicket never stalls the main thread on mid-range mobile devices.
   */
  public prewarmShotAudio() {
    if (typeof window === 'undefined' || this.prewarmScheduled) return;
    if (!this.soundEnabled && !this.crowdEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.ensureBufferCache(ctx);
    this.prewarmScheduled = true;

    const tasks: Array<() => void> = [
      () => this.getWhooshBuffer(ctx),
      () => this.getBatCrackBuffer(ctx, 'perfect'),
      () => this.getBatCrackBuffer(ctx, 'good'),
      () => this.getBatCrackBuffer(ctx, 'edge'),
      () => this.getBatCrackBuffer(ctx, 'lofted'),
      () => this.getCrowdCheerBuffers(ctx, 'four'),
      () => this.getCrowdCheerBuffers(ctx, 'wicket'),
      () => this.getCrowdCheerBuffers(ctx, 'six'),
      () => this.getCrowdCheerBuffers(ctx, 'win'),
    ];

    const runNext = (idx: number) => {
      if (idx >= tasks.length || this.cachedBufferCtx !== ctx) return;
      try {
        tasks[idx]();
      } catch {
        // Ignore non-fatal audio prewarm errors
      }
      const next = () => runNext(idx + 1);
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(next, { timeout: 600 });
      } else {
        window.setTimeout(next, 60);
      }
    };

    window.setTimeout(() => runNext(0), 250);
  }

  private getTargetCrowdLevel(): number {
    if (!this.crowdEnabled) return 0;
    // Noticeable, full stadium crowd bed that still breathes under commentary via duckFactor.
    return 0.28 * this.crowdVolume * this.duckFactor * this.cheerBoost;
  }

  private getCrowdBus(ctx: AudioContext): AudioNode {
    if (this.crowdBus && this.crowdBus.context === ctx) {
      return this.crowdBus;
    }
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.knee.value = 14;
    comp.ratio.value = 4;
    comp.attack.value = 0.008;
    comp.release.value = 0.18;
    comp.connect(ctx.destination);
    this.crowdBus = comp;
    return comp;
  }

  private triggerAmbientBoost(peakMultiplier: number, holdMs: number) {
    if (!this.crowdEnabled || !this.crowdRunning || !this.crowdGain || !this.ctx) return;
    if (this.cheerBoostTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.cheerBoostTimer);
      this.cheerBoostTimer = null;
    }
    this.cheerBoost = Math.max(this.cheerBoost, peakMultiplier);
    this.crowdGain.gain.setTargetAtTime(this.getTargetCrowdLevel(), this.ctx.currentTime, 0.14);
    if (typeof window !== 'undefined') {
      this.cheerBoostTimer = window.setTimeout(() => {
        this.cheerBoost = 1.0;
        this.cheerBoostTimer = null;
        if (this.crowdGain && this.ctx && this.crowdRunning) {
          this.crowdGain.gain.setTargetAtTime(this.getTargetCrowdLevel(), this.ctx.currentTime, 0.85);
        }
      }, holdMs);
    }
  }

  /** Creates a seamless looping stereo crowd-murmur buffer (pink/brown blend with subtle organic waves). */
  private createSeamlessCrowdBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * seconds);
    const fadeLen = Math.min(Math.floor(ctx.sampleRate * 0.45), Math.floor(length * 0.12));
    const buffer = ctx.createBuffer(2, length + fadeLen, ctx.sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      // Paul Kellet pink-noise filter state for warm, human-like spectrum
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      let brown = 0;
      const phaseA = ch * 1.7 + 0.3;
      const phaseB = ch * 2.3 + 1.1;
      for (let i = 0; i < data.length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;

        brown = (brown + 0.024 * white) / 1.024;
        const t = i / ctx.sampleRate;
        // Organic slow stadium murmur swell (different per channel for stereo width)
        const swell =
          0.86 +
          0.11 * Math.sin(2 * Math.PI * 0.33 * t + phaseA) +
          0.07 * Math.sin(2 * Math.PI * 0.67 * t + phaseB) +
          0.05 * Math.sin(2 * Math.PI * 1.45 * t + phaseA * 1.4);

        data[i] = (pink * 0.78 + brown * 1.65) * swell;
      }
    }

    // Equal-power crossfade the tail onto the head so the loop has zero click
    const out = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const src = buffer.getChannelData(ch);
      const dst = out.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        dst[i] = src[i];
      }
      for (let i = 0; i < fadeLen; i++) {
        const u = i / fadeLen;
        const fadeIn = Math.sin(u * Math.PI * 0.5);
        const fadeOut = Math.cos(u * Math.PI * 0.5);
        dst[i] = src[i] * fadeIn + src[length + i] * fadeOut;
      }
    }
    return out;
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
    // Keep the crowd energetic and clearly audible even while commentators speak.
    this.duckFactor = ducked ? 0.62 : 1.0;
    if (this.crowdGain && this.ctx && this.crowdRunning) {
      this.crowdGain.gain.setTargetAtTime(this.getTargetCrowdLevel(), this.ctx.currentTime, 0.22);
    }
  }

  public getAudioContext(): AudioContext | null {
    try {
      if (this.ctx && this.ctx.state === 'closed') {
        this.ctx = null;
        this.crowdBus = null;
      }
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
      this.crowdBus = null;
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

    const bus = this.getCrowdBus(ctx);
    const buffer = this.createSeamlessCrowdBuffer(ctx, 6.0);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;

    // Layer 1: Warm low stadium bowl body
    const lowBody = ctx.createBiquadFilter();
    lowBody.type = 'lowpass';
    lowBody.frequency.value = 340;
    lowBody.Q.value = 0.6;
    const lowGain = ctx.createGain();
    lowGain.gain.value = 0.55;

    // Layer 2: Natural vocal murmur formant (350–1050 Hz)
    const murmur = ctx.createBiquadFilter();
    murmur.type = 'bandpass';
    murmur.frequency.value = 640;
    murmur.Q.value = 0.62;
    const murmurGain = ctx.createGain();
    murmurGain.gain.value = 1.0;

    // Layer 3: Upper stadium buzz & subtle crowd chatter presence (cuts cleanly on phone speakers)
    const airBuzz = ctx.createBiquadFilter();
    airBuzz.type = 'bandpass';
    airBuzz.frequency.value = 1580;
    airBuzz.Q.value = 0.85;
    const airGain = ctx.createGain();
    airGain.gain.value = 0.34;

    const masterGain = ctx.createGain();
    masterGain.gain.value = 0;
    masterGain.gain.setTargetAtTime(this.getTargetCrowdLevel(), ctx.currentTime, 0.55);

    // Subtle organic LFOs so the stadium breathes naturally instead of sounding static
    const filterLfo = ctx.createOscillator();
    filterLfo.type = 'sine';
    filterLfo.frequency.value = 0.14;
    const filterLfoAmt = ctx.createGain();
    filterLfoAmt.gain.value = 135;
    filterLfo.connect(filterLfoAmt);
    filterLfoAmt.connect(murmur.frequency);

    const gainLfo = ctx.createOscillator();
    gainLfo.type = 'sine';
    gainLfo.frequency.value = 0.21;
    const gainLfoAmt = ctx.createGain();
    gainLfoAmt.gain.value = 0.12;
    gainLfo.connect(gainLfoAmt);
    gainLfoAmt.connect(murmurGain.gain);

    src.connect(lowBody);
    lowBody.connect(lowGain);
    lowGain.connect(masterGain);

    src.connect(murmur);
    murmur.connect(murmurGain);
    murmurGain.connect(masterGain);

    src.connect(airBuzz);
    airBuzz.connect(airGain);
    airGain.connect(masterGain);

    masterGain.connect(bus);

    src.start();
    filterLfo.start();
    gainLfo.start();

    this.crowdSource = src;
    this.crowdGain = masterGain;
    this.crowdFilterLfo = filterLfo;
    this.crowdGainLfo = gainLfo;
    this.crowdNodes = [
      lowBody,
      lowGain,
      murmur,
      murmurGain,
      airBuzz,
      airGain,
      filterLfoAmt,
      gainLfoAmt,
    ];
    this.crowdRunning = true;
  }

  public stopAmbientCrowd() {
    if (this.cheerBoostTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.cheerBoostTimer);
      this.cheerBoostTimer = null;
    }
    this.cheerBoost = 1.0;
    if (this.crowdGain && this.ctx) {
      this.crowdGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.15);
    }
    const stopNode = (node: OscillatorNode | AudioBufferSourceNode | null) => {
      if (!node) return;
      try {
        node.stop();
        node.disconnect();
      } catch {
        // Ignore if already stopped
      }
    };
    stopNode(this.crowdSource);
    stopNode(this.crowdFilterLfo);
    stopNode(this.crowdGainLfo);
    for (const n of this.crowdNodes) {
      try {
        n.disconnect();
      } catch {
        // Ignore
      }
    }
    if (this.crowdGain) {
      try {
        this.crowdGain.disconnect();
      } catch {
        // Ignore
      }
    }
    this.crowdSource = null;
    this.crowdFilterLfo = null;
    this.crowdGainLfo = null;
    this.crowdNodes = [];
    this.crowdGain = null;
    this.crowdRunning = false;
  }

  public playBroadcastCrowdSwell(intensity: 'opening' | 'walkout' | 'toss' | 'intro' | 'start') {
    if (!this.crowdEnabled || this.crowdVolume <= 0.01) return;
    const ctx = this.getAudioContext();
    if (!ctx) return;
    const bus = this.getCrowdBus(ctx);
    const now = ctx.currentTime;
    const dur = intensity === 'walkout' || intensity === 'start' ? 3.2 : intensity === 'opening' ? 2.8 : 2.1;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const rise = Math.pow(Math.min(1, t / 0.24), 0.78);
        const fall = Math.pow(1 - t, 1.05);
        const wave = 0.88 + 0.12 * Math.sin(t * Math.PI * (5 + ch));
        const w = Math.random() * 2 - 1;
        b0 = 0.996 * b0 + w * 0.055;
        b1 = 0.975 * b1 + w * 0.095;
        b2 = 0.86 * b2 + w * 0.16;
        d[i] = (b0 + b1 + b2 + w * 0.18) * rise * fall * wave * 1.45;
      }
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;

    const bodyFilt = ctx.createBiquadFilter();
    bodyFilt.type = 'bandpass';
    const baseFreq = intensity === 'toss' ? 520 : intensity === 'walkout' ? 780 : intensity === 'start' ? 920 : 650;
    bodyFilt.frequency.setValueAtTime(baseFreq * 0.88, now);
    bodyFilt.frequency.exponentialRampToValueAtTime(baseFreq * 1.38, now + dur * 0.42);
    bodyFilt.frequency.exponentialRampToValueAtTime(baseFreq * 0.82, now + dur);
    bodyFilt.Q.value = 0.72;

    const airFilt = ctx.createBiquadFilter();
    airFilt.type = 'bandpass';
    airFilt.frequency.setValueAtTime(baseFreq * 2.1, now);
    airFilt.frequency.exponentialRampToValueAtTime(baseFreq * 2.6, now + dur * 0.4);
    airFilt.Q.value = 0.9;
    const airGain = ctx.createGain();
    airGain.gain.value = 0.36;

    const gain = ctx.createGain();
    const peak =
      (intensity === 'walkout' || intensity === 'start' ? 0.54 : intensity === 'opening' ? 0.42 : 0.32) *
      this.crowdVolume *
      this.duckFactor;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + dur * 0.24);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(bodyFilt);
    bodyFilt.connect(gain);
    src.connect(airFilt);
    airFilt.connect(airGain);
    airGain.connect(gain);
    gain.connect(bus);
    src.start(now);

    this.triggerAmbientBoost(intensity === 'walkout' || intensity === 'start' ? 1.55 : 1.35, dur * 650);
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
    const src = ctx.createBufferSource();
    src.buffer = this.getWhooshBuffer(ctx);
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
    src.onended = () => {
      src.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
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

    // Sharp willow crack transient (cached buffer, zero per-shot synthesis stall)
    const noise = ctx.createBufferSource();
    noise.buffer = this.getBatCrackBuffer(ctx, quality);
    const filt = ctx.createBiquadFilter();
    filt.type = 'highpass';
    filt.frequency.value = quality === 'edge' ? 1800 : 950;
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(quality === 'perfect' || quality === 'lofted' ? 0.32 : 0.18, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    noise.connect(filt);
    filt.connect(nGain);
    nGain.connect(ctx.destination);
    osc.onended = () => {
      osc.disconnect();
      oscGain.disconnect();
    };
    noise.onended = () => {
      noise.disconnect();
      filt.disconnect();
      nGain.disconnect();
    };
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
    const bus = this.getCrowdBus(ctx);
    const now = ctx.currentTime;
    const isBig = intensity === 'six' || intensity === 'win';
    const dur = intensity === 'win' ? 4.6 : intensity === 'six' ? 3.6 : intensity === 'wicket' ? 2.9 : 2.7;

    const volScale = this.crowdEnabled ? this.crowdVolume : 0.45;
    if (volScale <= 0.01) {
      if (intensity === 'win' || intensity === 'six') {
        this.playFanfare(intensity === 'win' ? [523.25, 659.25, 783.99, 1046.5] : [440, 554.37, 659.25]);
      }
      return;
    }

    const { roarBuf, clapBuf } = this.getCrowdCheerBuffers(ctx, intensity);
    const basePeak =
      (intensity === 'win' ? 0.88 : intensity === 'six' ? 0.76 : intensity === 'wicket' ? 0.62 : 0.56) *
      volScale;

    // Layer 1: Deep chesty stadium roar
    const roarSrc = ctx.createBufferSource();
    roarSrc.buffer = roarBuf;
    const lowRoar = ctx.createBiquadFilter();
    lowRoar.type = 'bandpass';
    lowRoar.frequency.setValueAtTime(intensity === 'wicket' ? 380 : 520, now);
    lowRoar.frequency.exponentialRampToValueAtTime(isBig ? 740 : 480, now + dur * 0.35);
    lowRoar.frequency.exponentialRampToValueAtTime(360, now + dur);
    lowRoar.Q.value = 0.65;
    const lowGain = ctx.createGain();
    lowGain.gain.setValueAtTime(0.001, now);
    lowGain.gain.linearRampToValueAtTime(basePeak * 0.92, now + Math.min(0.28, dur * 0.12));
    lowGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    // Layer 2: Excited upper vocal cheer formant (cuts cleanly through Android phone speakers)
    const highRoar = ctx.createBiquadFilter();
    highRoar.type = 'bandpass';
    highRoar.frequency.setValueAtTime(intensity === 'wicket' ? 980 : 1220, now);
    highRoar.frequency.exponentialRampToValueAtTime(isBig ? 1850 : 1420, now + dur * 0.32);
    highRoar.frequency.exponentialRampToValueAtTime(920, now + dur);
    highRoar.Q.value = 0.82;
    const highGain = ctx.createGain();
    highGain.gain.setValueAtTime(0.001, now);
    highGain.gain.linearRampToValueAtTime(basePeak * 0.58, now + Math.min(0.24, dur * 0.11));
    highGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    // Layer 3: Rolling stadium applause / hand claps
    const clapSrc = ctx.createBufferSource();
    clapSrc.buffer = clapBuf;
    const clapFilt = ctx.createBiquadFilter();
    clapFilt.type = 'bandpass';
    clapFilt.frequency.value = 2350;
    clapFilt.Q.value = 0.9;
    const clapGain = ctx.createGain();
    clapGain.gain.setValueAtTime(0.001, now);
    clapGain.gain.linearRampToValueAtTime(basePeak * 0.28, now + Math.min(0.35, dur * 0.16));
    clapGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    roarSrc.connect(lowRoar);
    lowRoar.connect(lowGain);
    lowGain.connect(bus);

    roarSrc.connect(highRoar);
    highRoar.connect(highGain);
    highGain.connect(bus);

    clapSrc.connect(clapFilt);
    clapFilt.connect(clapGain);
    clapGain.connect(bus);

    roarSrc.onended = () => {
      roarSrc.disconnect();
      lowRoar.disconnect();
      lowGain.disconnect();
      highRoar.disconnect();
      highGain.disconnect();
    };
    clapSrc.onended = () => {
      clapSrc.disconnect();
      clapFilt.disconnect();
      clapGain.disconnect();
    };

    roarSrc.start(now);
    clapSrc.start(now);

    // Lift the underlying stadium ambience temporarily so the whole ground surges together
    this.triggerAmbientBoost(isBig ? 1.85 : 1.5, dur * 700);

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
