// Talking Buddies audio: one AudioContext whose output feeds both the speakers and a
// MediaStream (so recorded videos carry every sound), plus mic capture with a simple
// voice-activity detector that hands back each phrase the player speaks.
import { getSfxVolume, getVoiceVolume } from '@/lib/sfx';

let ctx: AudioContext | null = null;
let out: GainNode | null = null;       // all game sounds
let voiceOut: GainNode | null = null;  // buddy voice (repeats)
let recDest: MediaStreamAudioDestinationNode | null = null;
let noiseBuf: AudioBuffer | null = null;
export let voiceAnalyser: AnalyserNode | null = null;

export function audioCtx() {
  if (!ctx) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = new AC();
    const limiter = ctx.createDynamicsCompressor(); limiter.threshold.value = -6; limiter.ratio.value = 10;
    out = ctx.createGain(); out.gain.value = 1.1 * getSfxVolume() ** 2 + 0.05;
    voiceOut = ctx.createGain(); voiceOut.gain.value = 1.6 * getVoiceVolume() ** 2 + 0.05;
    voiceAnalyser = ctx.createAnalyser(); voiceAnalyser.fftSize = 512;
    voiceOut.connect(voiceAnalyser); voiceAnalyser.connect(limiter); out.connect(limiter);
    limiter.connect(ctx.destination);
    try { recDest = ctx.createMediaStreamDestination(); limiter.connect(recDest); } catch { recDest = null; }
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}
export const recordStream = () => recDest?.stream ?? null;
/** Feed a node (the mic) into recordings only, never the speakers. */
export function recordInput(node: AudioNode) { try { if (recDest) node.connect(recDest); } catch { /* ignore */ } }

type T = { f: number; to?: number; dur?: number; type?: OscillatorType; vol?: number; at?: number; dest?: AudioNode };
function tone({ f, to, dur = 0.15, type = 'sine', vol = 0.4, at = 0, dest }: T) {
  const c = audioCtx(); const t = c.currentTime + at;
  const o = c.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t);
  if (to) o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
  const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(dest ?? out!); o.start(t); o.stop(t + dur + 0.05);
}
function hiss({ dur = 0.2, vol = 0.4, type = 'lowpass' as BiquadFilterType, f = 1200, to, at = 0 }: { dur?: number; vol?: number; type?: BiquadFilterType; f?: number; to?: number; at?: number }) {
  const c = audioCtx(); const t = c.currentTime + at;
  const s = c.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
  const bq = c.createBiquadFilter(); bq.type = type; bq.frequency.setValueAtTime(f, t); if (to) bq.frequency.exponentialRampToValueAtTime(to, t + dur);
  const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(bq).connect(g).connect(out!); s.start(t); s.stop(t + dur + 0.05);
}

/** Cartoon gibberish voice: one blip per syllable, shaped by an intonation contour. */
export function babble(syllables: number, base: number, contour: 'up' | 'down' | 'flat' | 'laugh' | 'growl' = 'flat', gap = 0.11) {
  for (let i = 0; i < syllables; i++) {
    const k = syllables > 1 ? i / (syllables - 1) : 0;
    let f = base * (contour === 'up' ? 1 + k * 0.5 : contour === 'down' ? 1.3 - k * 0.5 : 1 + (Math.random() - 0.5) * 0.25);
    if (contour === 'laugh') f = base * (1.2 - k * 0.3);
    const dur = contour === 'growl' ? 0.5 : gap * 0.9;
    tone({ f, to: f * (contour === 'growl' ? 0.7 : 1.08), dur, type: contour === 'growl' ? 'sawtooth' : 'triangle', vol: 0.32, at: i * gap, dest: voiceOut! });
    tone({ f: f * 2.02, dur: dur * 0.7, type: 'sine', vol: 0.08, at: i * gap, dest: voiceOut! });
  }
}

export const snd = {
  poke() { tone({ f: 220, to: 90, dur: 0.12, vol: 0.5 }); },
  slap() { hiss({ dur: 0.09, vol: 0.9, type: 'highpass', f: 1800 }); tone({ f: 160, to: 70, dur: 0.15, vol: 0.4, type: 'square' }); },
  boing() { const c = audioCtx(); const t = c.currentTime; const o = c.createOscillator(); const lfo = c.createOscillator(); const lg = c.createGain();
    o.frequency.setValueAtTime(320, t); o.frequency.exponentialRampToValueAtTime(140, t + 0.45); lfo.frequency.value = 18; lg.gain.value = 30; lfo.connect(lg).connect(o.frequency);
    const g = c.createGain(); g.gain.setValueAtTime(0.45, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5); o.connect(g).connect(out!); o.start(t); lfo.start(t); o.stop(t + 0.55); lfo.stop(t + 0.55); },
  rustle() { hiss({ dur: 0.28, vol: 0.35, type: 'bandpass', f: 3000, to: 1500 }); },
  fold() { for (let i = 0; i < 3; i++) hiss({ dur: 0.18, vol: 0.35, type: 'bandpass', f: 2600 - i * 500, at: i * 0.12 }); },
  crunch() { for (let i = 0; i < 4; i++) hiss({ dur: 0.07, vol: 0.6, type: 'bandpass', f: 1800 + Math.random() * 1500, at: i * 0.18 }); },
  gulp() { for (let i = 0; i < 3; i++) tone({ f: 260, to: 520, dur: 0.12, vol: 0.4, at: i * 0.32 }); },
  belch() { const c = audioCtx(); const t = c.currentTime; const o = c.createOscillator(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(95, t); o.frequency.linearRampToValueAtTime(70, t + 0.5); o.frequency.linearRampToValueAtTime(60, t + 1.0);
    const lfo = c.createOscillator(); lfo.frequency.value = 27; const lg = c.createGain(); lg.gain.value = 14; lfo.connect(lg).connect(o.frequency);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 600; lp.Q.value = 4;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.9, t + 0.06); g.gain.setValueAtTime(0.9, t + 0.7); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.05);
    o.connect(lp).connect(g).connect(out!); o.start(t); lfo.start(t); o.stop(t + 1.1); lfo.stop(t + 1.1); hiss({ dur: 0.9, vol: 0.12, f: 400 }); },
  ring() { for (let r = 0; r < 2; r++) for (let i = 0; i < 8; i++) { tone({ f: 440, dur: 0.05, vol: 0.18, at: r * 1.2 + i * 0.05 }); tone({ f: 480, dur: 0.05, vol: 0.18, at: r * 1.2 + i * 0.05 }); } },
  click() { tone({ f: 1400, to: 600, dur: 0.04, vol: 0.4, type: 'square' }); },
  pour() { hiss({ dur: 0.7, vol: 0.3, type: 'bandpass', f: 600, to: 2400 }); },
  fizz() { hiss({ dur: 1.4, vol: 0.35, type: 'highpass', f: 4000 }); for (let i = 0; i < 8; i++) tone({ f: 900 + Math.random() * 900, dur: 0.05, vol: 0.12, at: Math.random() * 1.2 }); },
  boom() { hiss({ dur: 1.4, vol: 1, f: 900, to: 60 }); tone({ f: 120, to: 30, dur: 0.9, vol: 0.8 }); },
  magic() { [523, 659, 784, 1047, 1319].forEach((f, i) => tone({ f, dur: 0.25, vol: 0.22, at: i * 0.07, type: 'triangle' })); },
  whoosh() { hiss({ dur: 0.5, vol: 0.4, type: 'bandpass', f: 400, to: 3000 }); },
  crash() { hiss({ dur: 0.5, vol: 0.8, type: 'highpass', f: 2500 }); tone({ f: 200, to: 60, dur: 0.3, vol: 0.5, type: 'square' }); },
  creak() { tone({ f: 180, to: 260, dur: 0.35, vol: 0.12, type: 'sawtooth' }); },
  freeze() { [2093, 1760, 2349, 1976].forEach((f, i) => tone({ f, dur: 0.4, vol: 0.12, at: i * 0.08 })); },
  // bubble shower + boat ride
  pop() { const f = 520 + Math.random() * 420; tone({ f, to: f * 2.6, dur: 0.07, vol: 0.38 }); hiss({ dur: 0.05, vol: 0.18, type: 'highpass', f: 3500 }); },
  squeak() { tone({ f: 900, to: 1500, dur: 0.18, vol: 0.12, type: 'square' }); tone({ f: 1500, to: 1100, dur: 0.12, vol: 0.1, type: 'square', at: 0.18 }); },
  shower(dur = 5) {
    const c = audioCtx(); const t = c.currentTime;
    const s = c.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1800;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 7000;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.22, t + 0.3); g.gain.setValueAtTime(0.22, t + dur - 0.4); g.gain.linearRampToValueAtTime(0.0001, t + dur);
    s.connect(hp).connect(lp).connect(g).connect(out!); s.start(t); s.stop(t + dur + 0.05);
    for (let i = 0; i < dur * 4; i++) tone({ f: 1200 + Math.random() * 1600, to: 2400, dur: 0.04, vol: 0.05, at: Math.random() * (dur - 0.3) });
  },
  splash() { hiss({ dur: 0.5, vol: 0.6, type: 'bandpass', f: 1400, to: 300 }); for (let i = 0; i < 5; i++) { const f = 700 + Math.random() * 900; tone({ f, to: f * 1.8, dur: 0.06, vol: 0.12, at: 0.05 + Math.random() * 0.3 }); } },
  waves() { hiss({ dur: 2.2, vol: 0.14, type: 'lowpass', f: 500, to: 1400 }); },
  gull() { tone({ f: 1700, to: 1100, dur: 0.16, vol: 0.12, type: 'sawtooth' }); tone({ f: 1800, to: 1150, dur: 0.2, vol: 0.12, type: 'sawtooth', at: 0.22 }); },
  clap() { for (let i = 0; i < 18; i++) hiss({ dur: 0.05, vol: 0.25 + Math.random() * 0.2, type: 'bandpass', f: 1200 + Math.random() * 1200, at: Math.random() * 1.2 }); },
};

/**
 * Sing a short, freshly generated (original) melody as the buddy: a "la la" formant voice
 * on the voice bus (so the mouth follows it) with a soft plucked backing. Returns timing so
 * the caller can show lyrics line by line.
 */
export function sing(tonic: number, female: boolean, phrases = 4) {
  const c = audioCtx(); const t0 = c.currentTime + 0.05;
  const beat = 0.32; const intro = beat * 4; const gap = beat * 1;
  const scale = [0, 2, 4, 7, 9, 12, 14];
  const RHY = [[1, 1, 1, 1, 1, 1, 2], [0.5, 0.5, 1, 0.5, 0.5, 1, 1, 1, 2], [1, 0.5, 0.5, 1, 1, 1, 1, 2], [2, 1, 1, 1, 1, 2]];
  const rand = (n: number) => Math.floor(Math.random() * n);
  const make = (end: number) => { const r = RHY[rand(RHY.length)]; let i = 2 + rand(3); return r.map((d, j) => { if (j === r.length - 1) i = end; else i = Math.max(0, Math.min(scale.length - 1, i + rand(5) - 2)); return { st: scale[i], d }; }); };
  const A = make(3); const B = make(0); const A2 = A.slice(0, -1).concat({ st: scale[1], d: A[A.length - 1].d }); const C = make(0);
  const song = [A, B, A2, C].slice(0, phrases);
  // voice: sawtooth through two "ah" formants, with vibrato
  const o = c.createOscillator(); o.type = 'sawtooth';
  const body = c.createOscillator(); body.type = 'sine';
  const lfo = c.createOscillator(); lfo.frequency.value = 5.6; const lg = c.createGain(); lg.gain.value = tonic * 0.014; lfo.connect(lg); lg.connect(o.frequency); lg.connect(body.frequency);
  const F1 = female ? 850 : 720, F2 = female ? 1250 : 1100;
  const b1 = c.createBiquadFilter(); b1.type = 'bandpass'; b1.Q.value = 6; b1.frequency.value = F1;
  const b2 = c.createBiquadFilter(); b2.type = 'bandpass'; b2.Q.value = 8; b2.frequency.value = F2;
  const g = c.createGain(); g.gain.setValueAtTime(0.0001, t0);
  const bg = c.createGain(); bg.gain.value = 0.35;
  o.connect(b1).connect(g); o.connect(b2).connect(g); body.connect(bg).connect(g); g.connect(voiceOut!);
  const starts: { at: number; len: number }[] = [];
  let tn = t0 + intro;
  song.forEach((ph) => {
    const pStart = tn;
    ph.forEach(({ st, d }) => {
      const f = tonic * 2 ** (st / 12); const dn = d * beat;
      o.frequency.setTargetAtTime(f, tn, 0.012); body.frequency.setTargetAtTime(f, tn, 0.012);
      b1.frequency.setValueAtTime(320, tn); b1.frequency.linearRampToValueAtTime(F1, tn + 0.06);
      g.gain.setValueAtTime(0.0001, tn); g.gain.exponentialRampToValueAtTime(1.4, tn + 0.04); g.gain.setValueAtTime(1.4, tn + dn * 0.7); g.gain.exponentialRampToValueAtTime(0.0001, tn + dn * 0.94);
      tn += dn;
    });
    starts.push({ at: pStart - t0, len: tn - pStart });
    tn += gap;
  });
  const end = tn;
  o.frequency.setValueAtTime(tonic, t0); body.frequency.setValueAtTime(tonic, t0);
  [o, body, lfo].forEach((n) => { n.start(t0); n.stop(end + 0.1); });
  // backing: bass + plucked triads, I vi IV V
  const prog = [0, 9, 5, 7]; const bass = female ? tonic / 2 : tonic; const chord = female ? tonic : tonic * 2;
  for (let bt = 0, bar = 0; t0 + bt * beat < end - 0.05; bt += 4, bar++) {
    const root = prog[bar % 4]; const minor = root === 9;
    const tri = [0, minor ? 3 : 4, 7].map((x) => chord * 2 ** ((root + x) / 12));
    [0, 2].forEach((off) => { const at = t0 - c.currentTime + (bt + off) * beat; tri.forEach((f) => tone({ f, dur: beat * 1.6, vol: 0.05, type: 'triangle', at })); tone({ f: bass * 2 ** (root / 12), dur: beat * 1.8, vol: 0.12, at }); });
  }
  return { dur: end - t0 + 0.2, phrases: starts };
}

/** Play a recorded phrase back as the buddy (pitched up). Resolves when it ends. */
export function playVoice(samples: Float32Array, rate: number, sampleRate: number) {
  const c = audioCtx();
  const buf = c.createBuffer(1, samples.length, sampleRate); buf.getChannelData(0).set(samples);
  const s = c.createBufferSource(); s.buffer = buf; s.playbackRate.value = rate;
  s.connect(voiceOut!); s.start();
  return new Promise<void>((res) => { s.onended = () => res(); });
}

/** Mic capture with voice-activity detection. onPhrase gets each spoken phrase. */
export class Listener {
  stream: MediaStream | null = null;
  private proc: ScriptProcessorNode | null = null;
  private src: MediaStreamAudioSourceNode | null = null;
  private chunks: Float32Array[] = [];
  private pre: Float32Array[] = [];
  private speaking = false; private silence = 0; private floor = 0.01;
  muted = true; level = 0;
  onStart?: () => void;
  onPhrase?: (s: Float32Array, rate: number) => void;
  async start() {
    const c = audioCtx();
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    this.src = c.createMediaStreamSource(this.stream);
    this.proc = c.createScriptProcessor(2048, 1, 1);
    const sink = c.createGain(); sink.gain.value = 0;
    this.src.connect(this.proc); this.proc.connect(sink); sink.connect(c.destination);
    recordInput(this.src);
    const chunkSec = 2048 / c.sampleRate;
    this.proc.onaudioprocess = (e) => {
      const d = new Float32Array(e.inputBuffer.getChannelData(0));
      let sum = 0; for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
      const rms = Math.sqrt(sum / d.length); this.level = rms;
      if (this.muted) { this.speaking = false; this.chunks = []; this.pre = []; return; }
      const th = Math.max(0.025, this.floor * 3.2);
      if (!this.speaking) {
        this.floor = this.floor * 0.97 + rms * 0.03;
        this.pre.push(d); if (this.pre.length > 4) this.pre.shift();
        if (rms > th) { this.speaking = true; this.silence = 0; this.chunks = [...this.pre]; this.onStart?.(); }
        return;
      }
      this.chunks.push(d);
      this.silence = rms < th * 0.7 ? this.silence + chunkSec : 0;
      const len = this.chunks.length * chunkSec;
      if (this.silence > 0.75 || len > 9) {
        this.speaking = false;
        const total = this.chunks.reduce((n, a) => n + a.length, 0);
        if (len - this.silence > 0.25) {
          const all = new Float32Array(total); let o = 0; for (const a of this.chunks) { all.set(a, o); o += a.length; }
          this.onPhrase?.(all, c.sampleRate);
        }
        this.chunks = [];
      }
    };
  }
  get isSpeaking() { return this.speaking; }
  stop() { try { this.proc?.disconnect(); this.src?.disconnect(); } catch { /* ignore */ } this.stream?.getTracks().forEach((t) => t.stop()); this.stream = null; }
}
