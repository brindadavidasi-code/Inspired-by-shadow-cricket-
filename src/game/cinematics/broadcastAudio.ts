import { soundEngine } from '../audio';

export interface BroadcastAudioSettings {
  commentaryEnabled: boolean;
  commentaryVolume: number;
  crowdEnabled: boolean;
  crowdVolume: number;
  paEnabled: boolean;
  paVolume: number;
  musicEnabled: boolean;
  musicVolume: number;
}

/**
 * Manages lightweight pre-match broadcast ambience (NO text-to-speech voice):
 * - Procedural low-overhead stadium music bed (Web Audio, zero external files)
 * - Crowd swell & soft PA chime triggers via SoundEngine
 * - Clean teardown on skip/pause/background/unmount
 */
export class BroadcastAudioController {
  private settings: BroadcastAudioSettings = {
    commentaryEnabled: false,
    commentaryVolume: 0,
    crowdEnabled: true,
    crowdVolume: 0.55,
    paEnabled: true,
    paVolume: 0.45,
    musicEnabled: true,
    musicVolume: 0.35,
  };

  private musicTimer: number | null = null;
  private musicGain: GainNode | null = null;
  private musicActive = false;
  private paused = false;
  private musicStep = 0;

  public configure(next: BroadcastAudioSettings) {
    this.settings = {
      commentaryEnabled: false,
      commentaryVolume: 0,
      crowdEnabled: next.crowdEnabled,
      crowdVolume: Math.max(0, Math.min(1, next.crowdVolume)),
      paEnabled: next.paEnabled,
      paVolume: Math.max(0, Math.min(1, next.paVolume)),
      musicEnabled: next.musicEnabled,
      musicVolume: Math.max(0, Math.min(1, next.musicVolume)),
    };

    if (this.musicGain) {
      const ctx = soundEngine.getAudioContext();
      if (ctx) {
        this.musicGain.gain.setTargetAtTime(this.getTargetMusicLevel(), ctx.currentTime, 0.25);
      }
    }

    if (!this.settings.musicEnabled || this.settings.musicVolume <= 0.01) {
      this.stopMusicBed();
    }
  }

  private getTargetMusicLevel(): number {
    if (!this.settings.musicEnabled || this.paused) return 0;
    return 0.075 * this.settings.musicVolume;
  }

  private refreshMusicLevel() {
    if (!this.musicGain) return;
    const ctx = soundEngine.getAudioContext();
    if (!ctx) return;
    this.musicGain.gain.setTargetAtTime(this.getTargetMusicLevel(), ctx.currentTime, 0.22);
  }

  public startMusicBed(): void {
    if (
      this.musicActive ||
      this.paused ||
      !this.settings.musicEnabled ||
      this.settings.musicVolume <= 0.01
    ) {
      return;
    }
    const ctx = soundEngine.getAudioContext();
    if (!ctx) return;

    this.musicActive = true;
    const master = ctx.createGain();
    master.gain.value = 0.001;
    master.gain.setTargetAtTime(this.getTargetMusicLevel(), ctx.currentTime, 0.6);
    master.connect(ctx.destination);
    this.musicGain = master;
    this.musicStep = 0;

    // Subtle stadium broadcast harmonic pad (D minor -> Bb -> F -> C)
    const chords: number[][] = [
      [146.83, 220.0, 293.66],
      [116.54, 174.61, 233.08],
      [130.81, 174.61, 261.63],
      [130.81, 196.0, 261.63],
    ];

    const playChord = () => {
      if (!this.musicActive || !this.musicGain || this.paused) return;
      const activeCtx = soundEngine.getAudioContext();
      if (!activeCtx) return;
      const now = activeCtx.currentTime;
      const chord = chords[this.musicStep % chords.length];
      this.musicStep++;

      chord.forEach((freq, idx) => {
        if (!this.musicGain) return;
        const osc = activeCtx.createOscillator();
        const filt = activeCtx.createBiquadFilter();
        const env = activeCtx.createGain();
        osc.type = idx === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, now);
        filt.type = 'lowpass';
        filt.frequency.value = idx === 0 ? 420 : 780;
        env.gain.setValueAtTime(0.001, now);
        env.gain.linearRampToValueAtTime(idx === 0 ? 0.45 : 0.24, now + 0.45);
        env.gain.exponentialRampToValueAtTime(0.001, now + 2.35);
        osc.connect(filt);
        filt.connect(env);
        env.connect(this.musicGain);
        osc.start(now);
        osc.stop(now + 2.45);
      });
    };

    playChord();
    if (typeof window !== 'undefined') {
      this.musicTimer = window.setInterval(playChord, 2200);
    }
  }

  public stopMusicBed(): void {
    this.musicActive = false;
    if (this.musicTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    if (this.musicGain) {
      const ctx = soundEngine.getAudioContext();
      const g = this.musicGain;
      this.musicGain = null;
      if (ctx) {
        try {
          g.gain.setTargetAtTime(0, ctx.currentTime, 0.25);
          window.setTimeout(() => {
            try {
              g.disconnect();
            } catch {
              // Ignore already disconnected
            }
          }, 420);
        } catch {
          // Ignore audio teardown errors
        }
      }
    }
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    this.refreshMusicLevel();
  }

  public playSwell(intensity: 'opening' | 'walkout' | 'toss' | 'intro' | 'start'): void {
    if (this.paused) return;
    soundEngine.playBroadcastCrowdSwell(intensity);
  }

  public playPaChime(variant: 'welcome' | 'announce' | 'start' = 'announce'): void {
    if (this.paused) return;
    soundEngine.playPaChime(variant);
  }

  public stopAll(): void {
    this.stopMusicBed();
  }
}
