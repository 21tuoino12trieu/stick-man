export interface AudioContextLike {
  state: 'suspended' | 'running' | 'closed';
  currentTime: number;
  destination: unknown;
  resume(): Promise<void>;
  createOscillator(): OscillatorNode;
  createGain(): GainNode;
  createBiquadFilter(): BiquadFilterNode;
  createBuffer(channels: number, length: number, sampleRate: number): AudioBuffer;
  createBufferSource(): AudioBufferSourceNode;
  createDynamicsCompressor?: () => DynamicsCompressorNode;
}

export const MAX_CONCURRENT_VOICES = 12;
export const DEFAULT_SFX_VOLUME = 0.45;
const DEFAULT_SAMPLE_RATE = 44100;
const MIN_RAMP_GAIN = 0.0001;

interface ActiveVoice {
  id: number;
  startTime: number;
  endTime: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function defaultCreateContext(): AudioContextLike | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: new () => AudioContextLike;
    webkitAudioContext?: new () => AudioContextLike;
  };
  const Ctor = win.AudioContext ?? win.webkitAudioContext;
  if (!Ctor) return null;
  return new Ctor();
}

function fillWhiteNoiseBuffer(buffer: AudioBuffer): void {
  const data = buffer.getChannelData(0);
  let seed = 0x13579bdf;
  for (let i = 0; i < data.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = (seed / 0xffffffff) * 2 - 1;
  }
}

export class LiveSfxEngine {
  private readonly createContextFn: () => AudioContextLike | null;
  private ctx: AudioContextLike | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private volume = DEFAULT_SFX_VOLUME;
  private disposed = false;
  private activeVoices: ActiveVoice[] = [];
  private nextVoiceId = 1;
  private listenersAttached = false;

  private readonly handleGesture = (): void => {
    this.unlock();
  };

  constructor(createContext?: () => AudioContextLike | null) {
    this.createContextFn = createContext ?? defaultCreateContext;
    this.attachGestureListeners();
  }

  private attachGestureListeners(): void {
    if (
      this.listenersAttached ||
      this.disposed ||
      typeof window === 'undefined' ||
      typeof window.addEventListener !== 'function'
    ) {
      return;
    }
    window.addEventListener('pointerdown', this.handleGesture, { passive: true, once: true });
    window.addEventListener('keydown', this.handleGesture, { passive: true, once: true });
    this.listenersAttached = true;
  }

  private detachGestureListeners(): void {
    if (
      !this.listenersAttached ||
      typeof window === 'undefined' ||
      typeof window.removeEventListener !== 'function'
    ) {
      return;
    }
    window.removeEventListener('pointerdown', this.handleGesture);
    window.removeEventListener('keydown', this.handleGesture);
    this.listenersAttached = false;
  }

  unlock(): void {
    if (this.disposed) return;

    if (!this.ctx || this.ctx.state === 'closed') {
      try {
        const created = this.createContextFn();
        if (!created) return;

        const masterGain = created.createGain();
        masterGain.gain.value = this.muted ? 0 : this.volume;

        if (typeof created.createDynamicsCompressor === 'function') {
          const compressor = created.createDynamicsCompressor();
          compressor.threshold.value = -12;
          compressor.knee.value = 10;
          compressor.ratio.value = 6;
          compressor.attack.value = 0.003;
          compressor.release.value = 0.15;
          masterGain.connect(compressor);
          compressor.connect(created.destination as AudioNode);
        } else {
          masterGain.connect(created.destination as AudioNode);
        }

        const sampleRateRaw = (created as { sampleRate?: number }).sampleRate;
        const sampleRate =
          typeof sampleRateRaw === 'number' && Number.isFinite(sampleRateRaw) && sampleRateRaw > 0
            ? Math.round(sampleRateRaw)
            : DEFAULT_SAMPLE_RATE;

        const noiseBuffer = created.createBuffer(1, sampleRate, sampleRate);
        fillWhiteNoiseBuffer(noiseBuffer);

        this.ctx = created;
        this.masterGain = masterGain;
        this.noiseBuffer = noiseBuffer;
        this.activeVoices = [];
      } catch {
        this.ctx = null;
        this.masterGain = null;
        this.noiseBuffer = null;
        return;
      }
    }

    if (this.ctx.state === 'suspended') {
      try {
        const result = this.ctx.resume();
        if (result && typeof result.catch === 'function') {
          result.catch(() => {});
        }
      } catch {
        // Autoplay resume failure must never throw
      }
    }

    if (this.ctx.state === 'running') {
      this.detachGestureListeners();
    }
  }

  setMuted(muted: boolean): void {
    this.muted = Boolean(muted);
    if (this.masterGain) {
      this.masterGain.gain.value = this.muted ? 0 : this.volume;
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  setVolume(volume: number): void {
    if (!Number.isFinite(volume)) return;
    this.volume = clamp(volume, 0, 1);
    if (this.masterGain) {
      this.masterGain.gain.value = this.muted ? 0 : this.volume;
    }
  }

  getActiveVoiceCount(): number {
    if (this.disposed || !this.ctx || this.ctx.state !== 'running') {
      return 0;
    }
    this.pruneVoices(this.ctx.currentTime);
    return this.activeVoices.length;
  }

  private pruneVoices(now: number): void {
    if (this.activeVoices.length === 0) return;
    this.activeVoices = this.activeVoices.filter(
      (voice) => !(now >= voice.endTime && voice.endTime > voice.startTime),
    );
  }

  private acquireVoice(durationSeconds: number): number | null {
    if (this.disposed || !this.ctx || !this.masterGain || this.ctx.state !== 'running') {
      return null;
    }
    const now = this.ctx.currentTime;
    this.pruneVoices(now);
    if (this.activeVoices.length >= MAX_CONCURRENT_VOICES) {
      return null;
    }
    const id = this.nextVoiceId++;
    this.activeVoices.push({
      id,
      startTime: now,
      endTime: now + Math.max(0.01, durationSeconds),
    });
    return id;
  }

  private releaseVoice(id: number): void {
    const idx = this.activeVoices.findIndex((voice) => voice.id === id);
    if (idx !== -1) {
      this.activeVoices.splice(idx, 1);
    }
  }

  private spawnOscillator(
    ctx: AudioContextLike,
    dest: AudioNode,
    type: OscillatorType,
    startFreq: number,
    endFreq: number,
    startTime: number,
    duration: number,
    peakGain: number,
    voiceIdToBind?: number,
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const safeStartFreq = clamp(startFreq, 20, 20000);
    const safeEndFreq = clamp(endFreq, 20, 20000);
    const safeGain = Math.max(MIN_RAMP_GAIN, peakGain);
    const endTime = startTime + Math.max(0.01, duration);

    osc.type = type;
    osc.frequency.setValueAtTime(safeStartFreq, startTime);
    osc.frequency.exponentialRampToValueAtTime(safeEndFreq, endTime);

    gain.gain.setValueAtTime(MIN_RAMP_GAIN, startTime);
    gain.gain.linearRampToValueAtTime(safeGain, startTime + Math.min(0.012, duration * 0.25));
    gain.gain.exponentialRampToValueAtTime(MIN_RAMP_GAIN, endTime);

    osc.connect(gain);
    gain.connect(dest);

    if (voiceIdToBind !== undefined) {
      osc.onended = () => {
        this.releaseVoice(voiceIdToBind);
      };
    }

    osc.start(startTime);
    osc.stop(endTime);
  }

  private spawnNoise(
    ctx: AudioContextLike,
    dest: AudioNode,
    filterType: BiquadFilterType,
    startFreq: number,
    endFreq: number,
    q: number,
    startTime: number,
    duration: number,
    peakGain: number,
    voiceIdToBind?: number,
  ): void {
    if (!this.noiseBuffer) return;

    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    const safeStartFreq = clamp(startFreq, 40, 18000);
    const safeEndFreq = clamp(endFreq, 40, 18000);
    const safeGain = Math.max(MIN_RAMP_GAIN, peakGain);
    const endTime = startTime + Math.max(0.01, duration);

    source.buffer = this.noiseBuffer;

    filter.type = filterType;
    filter.frequency.setValueAtTime(safeStartFreq, startTime);
    filter.frequency.exponentialRampToValueAtTime(safeEndFreq, endTime);
    filter.Q.setValueAtTime(Math.max(0.1, q), startTime);

    gain.gain.setValueAtTime(safeGain, startTime);
    gain.gain.exponentialRampToValueAtTime(MIN_RAMP_GAIN, endTime);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    if (voiceIdToBind !== undefined) {
      source.onended = () => {
        this.releaseVoice(voiceIdToBind);
      };
    }

    source.start(startTime);
    source.stop(endTime);
  }

  playHit(heavy = false): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const duration = heavy ? 0.18 : 0.09;
    const voiceId = this.acquireVoice(duration);
    if (voiceId === null || !this.masterGain) return;

    const now = this.ctx.currentTime;
    try {
      this.spawnOscillator(
        this.ctx,
        this.masterGain,
        heavy ? 'triangle' : 'sine',
        heavy ? 210 : 185,
        heavy ? 36 : 54,
        now,
        duration,
        heavy ? 0.65 : 0.42,
        voiceId,
      );
      this.spawnNoise(
        this.ctx,
        this.masterGain,
        'bandpass',
        heavy ? 950 : 1500,
        heavy ? 220 : 650,
        heavy ? 1.0 : 1.4,
        now,
        heavy ? 0.14 : 0.06,
        heavy ? 0.48 : 0.28,
      );
    } catch {
      this.releaseVoice(voiceId);
    }
  }

  playComboHit(stepIndex: number): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const safeStep = Number.isFinite(stepIndex) ? clamp(Math.round(stepIndex), 0, 12) : 0;
    const isFinisher = safeStep >= 6;
    const duration = isFinisher ? 0.17 : 0.085;
    const voiceId = this.acquireVoice(duration);
    if (voiceId === null || !this.masterGain) return;

    const now = this.ctx.currentTime;
    const pitchScale = Math.pow(1.11, safeStep);
    try {
      this.spawnOscillator(
        this.ctx,
        this.masterGain,
        'triangle',
        220 * pitchScale,
        75 * pitchScale,
        now,
        duration,
        isFinisher ? 0.6 : 0.4,
        voiceId,
      );
      this.spawnNoise(
        this.ctx,
        this.masterGain,
        'bandpass',
        2200,
        900,
        1.6,
        now,
        0.055,
        isFinisher ? 0.42 : 0.26,
      );
    } catch {
      this.releaseVoice(voiceId);
    }
  }

  playHeal(): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const totalDuration = 0.42;
    const voiceId = this.acquireVoice(totalDuration);
    if (voiceId === null || !this.masterGain) return;

    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    try {
      for (let i = 0; i < notes.length; i++) {
        const start = now + i * 0.055;
        const noteDur = 0.24;
        this.spawnOscillator(
          this.ctx,
          this.masterGain,
          'sine',
          notes[i],
          notes[i] * 1.01,
          start,
          noteDur,
          0.24,
          i === notes.length - 1 ? voiceId : undefined,
        );
      }
    } catch {
      this.releaseVoice(voiceId);
    }
  }

  playLightning(): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const duration = 0.34;
    const voiceId = this.acquireVoice(duration);
    if (voiceId === null || !this.masterGain) return;

    const now = this.ctx.currentTime;
    try {
      this.spawnNoise(
        this.ctx,
        this.masterGain,
        'bandpass',
        3600,
        360,
        1.8,
        now,
        0.28,
        0.58,
        voiceId,
      );
      this.spawnOscillator(
        this.ctx,
        this.masterGain,
        'sawtooth',
        1450,
        75,
        now,
        0.18,
        0.34,
      );
      this.spawnOscillator(
        this.ctx,
        this.masterGain,
        'triangle',
        120,
        38,
        now + 0.04,
        0.28,
        0.45,
      );
    } catch {
      this.releaseVoice(voiceId);
    }
  }

  playTransform(): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const duration = 0.52;
    const voiceId = this.acquireVoice(duration);
    if (voiceId === null || !this.masterGain) return;

    const now = this.ctx.currentTime;
    try {
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(380, now);
      filter.frequency.exponentialRampToValueAtTime(3600, now + 0.45);
      filter.Q.setValueAtTime(2.4, now);
      filter.connect(this.masterGain);

      this.spawnOscillator(
        this.ctx,
        filter,
        'sawtooth',
        140,
        680,
        now,
        0.48,
        0.34,
        voiceId,
      );
      this.spawnOscillator(
        this.ctx,
        filter,
        'triangle',
        210,
        1020,
        now,
        0.46,
        0.24,
      );
      this.spawnNoise(
        this.ctx,
        this.masterGain,
        'bandpass',
        500,
        2400,
        1.2,
        now,
        duration,
        0.28,
      );
    } catch {
      this.releaseVoice(voiceId);
    }
  }

  playBeamCharge(): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const duration = 0.85;
    const voiceId = this.acquireVoice(duration);
    if (voiceId === null || !this.masterGain) return;

    const now = this.ctx.currentTime;
    try {
      this.spawnOscillator(
        this.ctx,
        this.masterGain,
        'sawtooth',
        180,
        960,
        now,
        duration,
        0.26,
        voiceId,
      );
      this.spawnOscillator(
        this.ctx,
        this.masterGain,
        'sine',
        185,
        985,
        now,
        duration,
        0.24,
      );
      this.spawnNoise(
        this.ctx,
        this.masterGain,
        'bandpass',
        400,
        2800,
        2.5,
        now,
        duration,
        0.22,
      );
    } catch {
      this.releaseVoice(voiceId);
    }
  }

  playBeamBlast(): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const duration = 0.68;
    const voiceId = this.acquireVoice(duration);
    if (voiceId === null || !this.masterGain) return;

    const now = this.ctx.currentTime;
    try {
      this.spawnOscillator(
        this.ctx,
        this.masterGain,
        'sawtooth',
        240,
        75,
        now,
        0.62,
        0.46,
        voiceId,
      );
      this.spawnOscillator(
        this.ctx,
        this.masterGain,
        'sine',
        130,
        42,
        now,
        0.42,
        0.55,
      );
      this.spawnNoise(
        this.ctx,
        this.masterGain,
        'bandpass',
        1300,
        320,
        0.9,
        now,
        duration,
        0.52,
      );
    } catch {
      this.releaseVoice(voiceId);
    }
  }

  playMeteor(): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const duration = 0.72;
    const voiceId = this.acquireVoice(duration);
    if (voiceId === null || !this.masterGain) return;

    const now = this.ctx.currentTime;
    try {
      this.spawnOscillator(
        this.ctx,
        this.masterGain,
        'sine',
        1050,
        160,
        now,
        0.24,
        0.26,
      );
      this.spawnOscillator(
        this.ctx,
        this.masterGain,
        'triangle',
        115,
        28,
        now + 0.12,
        0.56,
        0.65,
        voiceId,
      );
      this.spawnNoise(
        this.ctx,
        this.masterGain,
        'lowpass',
        900,
        110,
        1.1,
        now + 0.1,
        0.6,
        0.56,
      );
    } catch {
      this.releaseVoice(voiceId);
    }
  }

  playBeamClash(): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const duration = 0.65;
    const voiceId = this.acquireVoice(duration);
    if (voiceId === null || !this.masterGain) return;

    const now = this.ctx.currentTime;
    try {
      this.spawnOscillator(
        this.ctx,
        this.masterGain,
        'sawtooth',
        150,
        240,
        now,
        duration,
        0.3,
        voiceId,
      );
      this.spawnOscillator(
        this.ctx,
        this.masterGain,
        'sawtooth',
        157,
        249,
        now,
        duration,
        0.28,
      );
      this.spawnNoise(
        this.ctx,
        this.masterGain,
        'bandpass',
        1800,
        1100,
        2.2,
        now,
        0.6,
        0.34,
      );
    } catch {
      this.releaseVoice(voiceId);
    }
  }

  playKO(): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const duration = 0.68;
    const voiceId = this.acquireVoice(duration);
    if (voiceId === null || !this.masterGain) return;

    const now = this.ctx.currentTime;
    try {
      this.spawnOscillator(
        this.ctx,
        this.masterGain,
        'sine',
        160,
        30,
        now,
        duration,
        0.68,
        voiceId,
      );
      this.spawnOscillator(
        this.ctx,
        this.masterGain,
        'sawtooth',
        340,
        62,
        now,
        0.52,
        0.36,
      );
      this.spawnNoise(
        this.ctx,
        this.masterGain,
        'lowpass',
        1100,
        130,
        1.2,
        now,
        0.6,
        0.48,
      );
    } catch {
      this.releaseVoice(voiceId);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.detachGestureListeners();
    this.activeVoices = [];
    this.noiseBuffer = null;
    if (this.masterGain && typeof this.masterGain.disconnect === 'function') {
      try {
        this.masterGain.disconnect();
      } catch {
        // ignore disconnect errors during teardown
      }
    }
    this.masterGain = null;
    if (this.ctx) {
      const closeFn = (this.ctx as { close?: () => Promise<void> }).close;
      if (typeof closeFn === 'function') {
        try {
          const res = closeFn.call(this.ctx);
          if (res && typeof res.catch === 'function') {
            res.catch(() => {});
          }
        } catch {
          // ignore close errors during teardown
        }
      }
    }
    this.ctx = null;
  }
}
