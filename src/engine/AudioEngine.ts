// Web Audio API Engine with Master/Music/MusicDuck/SFX/Ambience/UI Buses & Procedural Nordic Audio (audio-design)
import { BiomeId } from "../shared/gameData";

export type AudioBusName = "Master" | "Music" | "SFX" | "Ambience" | "UI";

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private musicDuckBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private ambienceBus: GainNode | null = null;
  private uiBus: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private musicTimer: number | null = null;
  private activeBiome: BiomeId = BiomeId.Meadows;
  private isBossFight = false;
  private isSailing = false;
  private noteIndex = 0;

  private sliders: Record<AudioBusName, number> = {
    Master: 0.8,
    Music: 0.55,
    SFX: 0.85,
    Ambience: 0.65,
    UI: 0.75,
  };

  public ensureStarted(): void {
    if (typeof window === "undefined") return;
    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      this.ctx = new AudioCtor();

      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -3;
      limiter.ratio.value = 12;

      this.masterGain = this.ctx.createGain();
      this.musicDuckBus = this.ctx.createGain();
      this.musicBus = this.ctx.createGain();
      this.sfxBus = this.ctx.createGain();
      this.ambienceBus = this.ctx.createGain();
      this.uiBus = this.ctx.createGain();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;

      // Bus graph: Music -> MusicDuck -> Master -> Limiter -> Analyser -> Destination
      this.musicBus.connect(this.musicDuckBus);
      this.musicDuckBus.connect(this.masterGain);
      this.sfxBus.connect(this.masterGain);
      this.ambienceBus.connect(this.masterGain);
      this.uiBus.connect(this.masterGain);

      this.masterGain.connect(limiter);
      limiter.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);

      for (const bus of Object.keys(this.sliders) as AudioBusName[]) {
        this.applyBusGain(bus);
      }

      this.startAdaptiveMusicLoop();
    }

    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
  }

  public setBusVolume(bus: AudioBusName, slider01: number): void {
    const clamped = Math.max(0, Math.min(1, slider01));
    this.sliders[bus] = clamped;
    this.applyBusGain(bus);
  }

  public getBusVolume(bus: AudioBusName): number {
    return this.sliders[bus];
  }

  private applyBusGain(bus: AudioBusName): void {
    if (!this.ctx) return;
    const s = this.sliders[bus];
    const gain = s <= 0 ? 0 : s * s; // audio-design Pattern 1: squared slider curve
    const node =
      bus === "Master"
        ? this.masterGain
        : bus === "Music"
          ? this.musicBus
          : bus === "SFX"
            ? this.sfxBus
            : bus === "Ambience"
              ? this.ambienceBus
              : this.uiBus;
    node?.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.03);
  }

  public duckMusic(active: boolean): void {
    if (!this.ctx || !this.musicDuckBus) return;
    const targetGain = active ? 0.28 : 1.0;
    this.musicDuckBus.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.12);
  }

  public updateMusicContext(biome: BiomeId, bossFight: boolean, sailing: boolean): void {
    this.activeBiome = biome;
    this.isBossFight = bossFight;
    this.isSailing = sailing;
  }

  private startAdaptiveMusicLoop(): void {
    if (this.musicTimer !== null || typeof window === "undefined") return;
    const meadowsScale = [220, 261.63, 293.66, 329.63, 392.0, 440.0];
    const forestScale = [196, 233.08, 261.63, 293.66, 349.23, 392.0];
    const bossScale = [110, 110, 146.83, 130.81, 164.81, 110];

    this.musicTimer = window.setInterval(() => {
      if (!this.ctx || !this.musicBus || this.ctx.state !== "running") return;
      if (this.sliders.Master <= 0 || this.sliders.Music <= 0) return;

      const now = this.ctx.currentTime;
      const scale = this.isBossFight
        ? bossScale
        : this.activeBiome === BiomeId.Meadows
          ? meadowsScale
          : forestScale;

      const note = scale[this.noteIndex % scale.length];
      this.noteIndex++;

      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = this.isBossFight ? "sawtooth" : this.isSailing ? "triangle" : "sine";
      osc.frequency.setValueAtTime(note, now);

      const amp = this.isBossFight ? 0.08 : 0.045;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(amp, now + 0.08);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.35);

      osc.connect(gain);
      gain.connect(this.musicBus);
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
      };
      osc.start(now);
      osc.stop(now + 1.4);
    }, 950);
  }

  public playSfx(
    kind: "footstep" | "hit" | "parry" | "chop" | "treefall" | "mine" | "bow" | "build" | "pickup" | "ui" | "boss",
    worldOffset?: { x: number; y: number; z: number }
  ): void {
    this.ensureStarted();
    if (!this.ctx || !this.sfxBus || !this.uiBus) return;
    if (this.ctx.state !== "running") return;

    const now = this.ctx.currentTime;
    const pitchJitter = 1 + (Math.random() - 0.5) * 0.14;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    let baseFreq = 220;
    let dur = 0.14;
    let amp = 0.18;
    let type: OscillatorType = "triangle";

    switch (kind) {
      case "footstep":
        baseFreq = 95;
        dur = 0.07;
        amp = 0.06;
        type = "sine";
        break;
      case "hit":
        baseFreq = 140;
        dur = 0.16;
        amp = 0.25;
        type = "sawtooth";
        break;
      case "parry":
        baseFreq = 920;
        dur = 0.28;
        amp = 0.3;
        type = "square";
        break;
      case "chop":
        baseFreq = 185;
        dur = 0.12;
        amp = 0.22;
        type = "triangle";
        break;
      case "treefall":
        baseFreq = 68;
        dur = 0.55;
        amp = 0.32;
        type = "sawtooth";
        break;
      case "mine":
        baseFreq = 620;
        dur = 0.14;
        amp = 0.2;
        type = "square";
        break;
      case "bow":
        baseFreq = 320;
        dur = 0.12;
        amp = 0.16;
        type = "triangle";
        break;
      case "build":
        baseFreq = 240;
        dur = 0.15;
        amp = 0.2;
        type = "triangle";
        break;
      case "pickup":
        baseFreq = 540;
        dur = 0.11;
        amp = 0.14;
        type = "sine";
        break;
      case "ui":
        baseFreq = 440;
        dur = 0.06;
        amp = 0.1;
        type = "sine";
        break;
      case "boss":
        baseFreq = 82;
        dur = 0.85;
        amp = 0.35;
        type = "sawtooth";
        break;
    }

    osc.type = type;
    osc.frequency.setValueAtTime(baseFreq * pitchJitter, now);
    if (kind === "treefall" || kind === "hit") {
      osc.frequency.exponentialRampToValueAtTime(42, now + dur);
    } else if (kind === "pickup") {
      osc.frequency.exponentialRampToValueAtTime(780, now + dur);
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(amp, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    const dest = kind === "ui" ? this.uiBus : this.sfxBus;
    let panner: PannerNode | null = null;
    if (worldOffset && this.ctx.createPanner && kind !== "ui" && kind !== "footstep") {
      panner = this.ctx.createPanner();
      panner.panningModel = "equalpower";
      panner.positionX.value = worldOffset.x;
      panner.positionY.value = worldOffset.y;
      panner.positionZ.value = worldOffset.z;
      osc.connect(gain);
      gain.connect(panner);
      panner.connect(dest);
    } else {
      osc.connect(gain);
      gain.connect(dest);
    }

    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
      panner?.disconnect();
    };
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  /** Signal-path probe for audio-design verification */
  public sampleSignalRms(): number {
    if (!this.analyser) return 0;
    const buf = new Float32Array(this.analyser.fftSize);
    this.analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    return Math.sqrt(sum / buf.length);
  }

  public dispose(): void {
    if (this.musicTimer !== null && typeof window !== "undefined") {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}
