import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SFX_VOLUME,
  LiveSfxEngine,
  MAX_CONCURRENT_VOICES,
  type AudioContextLike,
} from '../../src/live/sfx';

interface MockAudioParam {
  value: number;
  setValueAtTime: ReturnType<typeof vi.fn>;
  linearRampToValueAtTime: ReturnType<typeof vi.fn>;
  exponentialRampToValueAtTime: ReturnType<typeof vi.fn>;
}

interface MockScheduledNode {
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  onended: (() => void) | null;
}

interface MockOscillatorNode extends MockScheduledNode {
  type: OscillatorType;
  frequency: MockAudioParam;
}

interface MockGainNode {
  gain: MockAudioParam;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
}

interface MockFilterNode {
  type: BiquadFilterType;
  frequency: MockAudioParam;
  Q: MockAudioParam;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
}

interface MockBufferSourceNode extends MockScheduledNode {
  buffer: AudioBuffer | null;
}

interface MockCompressorNode {
  threshold: { value: number };
  knee: { value: number };
  ratio: { value: number };
  attack: { value: number };
  release: { value: number };
  connect: ReturnType<typeof vi.fn>;
}

function createAudioParam(initial = 0): MockAudioParam {
  const param: MockAudioParam = {
    value: initial,
    setValueAtTime: vi.fn((val: number) => {
      param.value = val;
    }),
    linearRampToValueAtTime: vi.fn((val: number) => {
      param.value = val;
    }),
    exponentialRampToValueAtTime: vi.fn((val: number) => {
      if (val <= 0) {
        throw new RangeError(`exponentialRampToValueAtTime requires positive value, got ${val}`);
      }
      param.value = val;
    }),
  };
  return param;
}

function createMockAudioContext(options: {
  initialState?: 'suspended' | 'running' | 'closed';
  withCompressor?: boolean;
  resumeImpl?: () => Promise<void>;
  sampleRate?: number;
} = {}) {
  const oscillators: MockOscillatorNode[] = [];
  const gains: MockGainNode[] = [];
  const filters: MockFilterNode[] = [];
  const bufferSources: MockBufferSourceNode[] = [];
  const buffers: { channels: number; length: number; sampleRate: number; data: Float32Array }[] = [];
  const compressors: MockCompressorNode[] = [];

  const ctx: AudioContextLike & {
    sampleRate: number;
    close: ReturnType<typeof vi.fn>;
  } = {
    state: options.initialState ?? 'running',
    currentTime: 0,
    sampleRate: options.sampleRate ?? 48000,
    destination: { kind: 'destination' },
    resume: vi.fn(options.resumeImpl ?? (async () => {
      ctx.state = 'running';
    })),
    close: vi.fn(async () => {
      ctx.state = 'closed';
    }),
    createOscillator: vi.fn(() => {
      const node: MockOscillatorNode = {
        type: 'sine',
        frequency: createAudioParam(440),
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        onended: null,
      };
      oscillators.push(node);
      return node as unknown as OscillatorNode;
    }),
    createGain: vi.fn(() => {
      const node: MockGainNode = {
        gain: createAudioParam(1),
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      gains.push(node);
      return node as unknown as GainNode;
    }),
    createBiquadFilter: vi.fn(() => {
      const node: MockFilterNode = {
        type: 'lowpass',
        frequency: createAudioParam(350),
        Q: createAudioParam(1),
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      filters.push(node);
      return node as unknown as BiquadFilterNode;
    }),
    createBuffer: vi.fn((channels: number, length: number, sampleRate: number) => {
      const data = new Float32Array(length);
      buffers.push({ channels, length, sampleRate, data });
      return {
        numberOfChannels: channels,
        length,
        sampleRate,
        getChannelData: () => data,
      } as unknown as AudioBuffer;
    }),
    createBufferSource: vi.fn(() => {
      const node: MockBufferSourceNode = {
        buffer: null,
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        onended: null,
      };
      bufferSources.push(node);
      return node as unknown as AudioBufferSourceNode;
    }),
  };

  if (options.withCompressor) {
    ctx.createDynamicsCompressor = vi.fn(() => {
      const comp: MockCompressorNode = {
        threshold: { value: 0 },
        knee: { value: 0 },
        ratio: { value: 1 },
        attack: { value: 0 },
        release: { value: 0 },
        connect: vi.fn(),
      };
      compressors.push(comp);
      return comp as unknown as DynamicsCompressorNode;
    });
  }

  const totalSpawnedNodes = () =>
    oscillators.length + gains.length + filters.length + bufferSources.length;

  return {
    ctx,
    oscillators,
    gains,
    filters,
    bufferSources,
    buffers,
    compressors,
    totalSpawnedNodes,
  };
}

function triggerAllSfx(sfx: LiveSfxEngine): void {
  sfx.playHit(false);
  sfx.playHit(true);
  sfx.playComboHit(0);
  sfx.playHeal();
  sfx.playLightning();
  sfx.playTransform();
  sfx.playBeamCharge();
  sfx.playBeamBlast();
  sfx.playMeteor();
  sfx.playBeamClash();
  sfx.playKO();
}

describe('LiveSfxEngine', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('never creates AudioContext on construction or play* before unlock()', () => {
    const mock = createMockAudioContext();
    const createContext = vi.fn(() => mock.ctx);
    const sfx = new LiveSfxEngine(createContext);

    expect(createContext).not.toHaveBeenCalled();

    triggerAllSfx(sfx);

    expect(createContext).not.toHaveBeenCalled();
    expect(mock.totalSpawnedNodes()).toBe(0);
    expect(sfx.getActiveVoiceCount()).toBe(0);
  });

  it('is a safe no-op in headless environments without AudioContext', () => {
    const sfx = new LiveSfxEngine();
    expect(() => sfx.unlock()).not.toThrow();
    expect(() => triggerAllSfx(sfx)).not.toThrow();
    expect(sfx.getActiveVoiceCount()).toBe(0);
    expect(() => sfx.dispose()).not.toThrow();

    const nullFactory = vi.fn(() => null);
    const sfxNull = new LiveSfxEngine(nullFactory);
    expect(() => sfxNull.unlock()).not.toThrow();
    expect(nullFactory).toHaveBeenCalledTimes(1);
    expect(() => triggerAllSfx(sfxNull)).not.toThrow();
  });

  it('catches context constructor errors and rejected/throwing resume() safely', async () => {
    const throwingEngine = new LiveSfxEngine(() => {
      throw new Error('AudioContext blocked');
    });
    expect(() => throwingEngine.unlock()).not.toThrow();
    expect(() => throwingEngine.playHit()).not.toThrow();

    const rejectedMock = createMockAudioContext({
      initialState: 'suspended',
      resumeImpl: () => Promise.reject(new Error('Autoplay blocked')),
    });
    const rejectedEngine = new LiveSfxEngine(() => rejectedMock.ctx);
    expect(() => rejectedEngine.unlock()).not.toThrow();
    await Promise.resolve();
    expect(rejectedMock.ctx.resume).toHaveBeenCalledTimes(1);

    // Suspended context allocates zero nodes on play*
    const beforeNodes = rejectedMock.totalSpawnedNodes();
    triggerAllSfx(rejectedEngine);
    expect(rejectedMock.totalSpawnedNodes()).toBe(beforeNodes);

    const syncThrowMock = createMockAudioContext({
      initialState: 'suspended',
      resumeImpl: () => {
        throw new Error('Sync resume failure');
      },
    });
    const syncThrowEngine = new LiveSfxEngine(() => syncThrowMock.ctx);
    expect(() => syncThrowEngine.unlock()).not.toThrow();
  });

  it('creates context once on unlock(), resumes suspended contexts, and pre-generates a single 1s white-noise buffer', () => {
    const mock = createMockAudioContext({ initialState: 'suspended', withCompressor: true });
    const createContext = vi.fn(() => mock.ctx);
    const sfx = new LiveSfxEngine(createContext);

    sfx.unlock();
    expect(createContext).toHaveBeenCalledTimes(1);
    expect(mock.ctx.resume).toHaveBeenCalledTimes(1);
    expect(mock.ctx.createBuffer).toHaveBeenCalledTimes(1);
    expect(mock.buffers[0].channels).toBe(1);
    expect(mock.buffers[0].length).toBe(48000);
    expect(mock.buffers[0].sampleRate).toBe(48000);
    expect(mock.compressors).toHaveLength(1);

    // Check buffer contains non-zero white noise bounded within [-1, 1]
    const data = mock.buffers[0].data;
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < data.length; i++) {
      if (data[i] < min) min = data[i];
      if (data[i] > max) max = data[i];
    }
    expect(min).toBeGreaterThanOrEqual(-1);
    expect(max).toBeLessThanOrEqual(1);
    expect(max - min).toBeGreaterThan(1.5);

    // Subsequent unlock() when running does not recreate context or buffer
    mock.ctx.state = 'running';
    sfx.unlock();
    expect(createContext).toHaveBeenCalledTimes(1);
    expect(mock.ctx.createBuffer).toHaveBeenCalledTimes(1);

    // Playing all 10 triggers never allocates a new noise buffer
    triggerAllSfx(sfx);
    expect(mock.ctx.createBuffer).toHaveBeenCalledTimes(1);
  });

  it('synthesizes all 10 combat SFX triggers with valid positive scheduling and zero errors', () => {
    const mock = createMockAudioContext({ initialState: 'running' });
    const sfx = new LiveSfxEngine(() => mock.ctx);
    sfx.unlock();

    const triggers: Array<[string, () => void]> = [
      ['playHit(false)', () => sfx.playHit(false)],
      ['playHit(true)', () => sfx.playHit(true)],
      ['playComboHit', () => sfx.playComboHit(3)],
      ['playHeal', () => sfx.playHeal()],
      ['playLightning', () => sfx.playLightning()],
      ['playTransform', () => sfx.playTransform()],
      ['playBeamCharge', () => sfx.playBeamCharge()],
      ['playBeamBlast', () => sfx.playBeamBlast()],
      ['playMeteor', () => sfx.playMeteor()],
      ['playBeamClash', () => sfx.playBeamClash()],
      ['playKO', () => sfx.playKO()],
    ];

    for (const [name, fn] of triggers) {
      const prevOsc = mock.oscillators.length;
      const prevSources = mock.bufferSources.length;
      mock.ctx.currentTime += 5; // advance past previous trigger so voice cap isn't hit
      expect(() => fn(), name).not.toThrow();
      const created =
        (mock.oscillators.length - prevOsc) + (mock.bufferSources.length - prevSources);
      expect(created, `${name} should allocate audio nodes`).toBeGreaterThan(0);
    }

    // Verify all scheduled start/stop times are finite and stop > start
    for (const osc of mock.oscillators) {
      const startTime = osc.start.mock.calls[0]?.[0] as number;
      const stopTime = osc.stop.mock.calls[0]?.[0] as number;
      expect(Number.isFinite(startTime)).toBe(true);
      expect(Number.isFinite(stopTime)).toBe(true);
      expect(stopTime).toBeGreaterThan(startTime);
    }
    for (const src of mock.bufferSources) {
      expect(src.buffer).not.toBeNull();
      const startTime = src.start.mock.calls[0]?.[0] as number;
      const stopTime = src.stop.mock.calls[0]?.[0] as number;
      expect(stopTime).toBeGreaterThan(startTime);
    }
  });

  it('scales combo hit pitch upward across steps and handles non-finite stepIndex', () => {
    const mock = createMockAudioContext({ initialState: 'running' });
    const sfx = new LiveSfxEngine(() => mock.ctx);
    sfx.unlock();

    sfx.playComboHit(0);
    const freq0 = mock.oscillators[0].frequency.setValueAtTime.mock.calls[0][0] as number;

    sfx.playComboHit(5);
    const freq5 = mock.oscillators[1].frequency.setValueAtTime.mock.calls[0][0] as number;

    expect(freq5).toBeGreaterThan(freq0);
    expect(() => sfx.playComboHit(Number.NaN)).not.toThrow();
    expect(() => sfx.playComboHit(-4)).not.toThrow();
  });

  it('enforces MAX_CONCURRENT_VOICES = 12 and releases voices on expiration or onended', () => {
    const mock = createMockAudioContext({ initialState: 'running' });
    const sfx = new LiveSfxEngine(() => mock.ctx);
    sfx.unlock();

    for (let i = 0; i < 25; i++) {
      sfx.playHit(false);
    }

    expect(MAX_CONCURRENT_VOICES).toBe(12);
    expect(sfx.getActiveVoiceCount()).toBe(12);
    // Only 12 voices should have spawned oscillators (1 osc per hit)
    expect(mock.oscillators).toHaveLength(12);

    // Firing onended on 2 voices frees 2 slots immediately
    mock.oscillators[0].onended?.();
    mock.oscillators[1].onended?.();
    expect(sfx.getActiveVoiceCount()).toBe(10);

    // Advancing currentTime past voice duration prunes remaining voices
    mock.ctx.currentTime += 1.0;
    expect(sfx.getActiveVoiceCount()).toBe(0);

    // Can play again once slots are free
    sfx.playKO();
    expect(sfx.getActiveVoiceCount()).toBe(1);
  });

  it('supports mute and clamped volume controls with zero-node no-op when muted', () => {
    const mock = createMockAudioContext({ initialState: 'running' });
    const sfx = new LiveSfxEngine(() => mock.ctx);
    sfx.unlock();

    expect(sfx.isMuted()).toBe(false);
    expect(mock.gains[0].gain.value).toBeCloseTo(DEFAULT_SFX_VOLUME, 6);

    sfx.setVolume(2.5);
    expect(mock.gains[0].gain.value).toBe(1);

    sfx.setVolume(-0.5);
    expect(mock.gains[0].gain.value).toBe(0);

    sfx.setVolume(0.7);
    expect(mock.gains[0].gain.value).toBeCloseTo(0.7, 6);

    sfx.setVolume(Number.NaN);
    expect(mock.gains[0].gain.value).toBeCloseTo(0.7, 6);

    sfx.setMuted(true);
    expect(sfx.isMuted()).toBe(true);
    expect(mock.gains[0].gain.value).toBe(0);

    const nodesBeforeMutedPlay = mock.totalSpawnedNodes();
    triggerAllSfx(sfx);
    expect(mock.totalSpawnedNodes()).toBe(nodesBeforeMutedPlay);

    sfx.setVolume(0.35);
    expect(mock.gains[0].gain.value).toBe(0); // stays silent while muted

    sfx.setMuted(false);
    expect(sfx.isMuted()).toBe(false);
    expect(mock.gains[0].gain.value).toBeCloseTo(0.35, 6);
  });

  it('attaches passive one-time gesture listeners when window exists and cleans them up on dispose()', () => {
    const listeners = new Map<string, Set<EventListener>>();
    const addEventListener = vi.fn((type: string, fn: EventListener) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    });
    const removeEventListener = vi.fn((type: string, fn: EventListener) => {
      listeners.get(type)?.delete(fn);
    });

    const mock = createMockAudioContext({ initialState: 'running' });
    const createContext = vi.fn(() => mock.ctx);

    vi.stubGlobal('window', { addEventListener, removeEventListener });

    const sfx = new LiveSfxEngine(createContext);
    expect(addEventListener).toHaveBeenCalledWith('pointerdown', expect.any(Function), {
      passive: true,
      once: true,
    });
    expect(addEventListener).toHaveBeenCalledWith('keydown', expect.any(Function), {
      passive: true,
      once: true,
    });

    // Simulate user pointerdown gesture
    const pointerListeners = Array.from(listeners.get('pointerdown') ?? []);
    expect(pointerListeners).toHaveLength(1);
    pointerListeners[0]({} as Event);

    expect(createContext).toHaveBeenCalledTimes(1);
    expect(removeEventListener).toHaveBeenCalledWith('pointerdown', expect.any(Function));
    expect(removeEventListener).toHaveBeenCalledWith('keydown', expect.any(Function));

    sfx.dispose();
    expect(mock.ctx.close).toHaveBeenCalledTimes(1);
    expect(sfx.getActiveVoiceCount()).toBe(0);

    // Further play/unlock after dispose are safe no-ops
    const countBefore = mock.totalSpawnedNodes();
    sfx.unlock();
    sfx.playHit();
    expect(mock.totalSpawnedNodes()).toBe(countBefore);
  });
});
