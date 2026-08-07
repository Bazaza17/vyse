// lib/acoustic.ts
// Lane A owns this. Acoustic modem: text in → sound out → text on the other side.
//
// Requires HTTPS (Vercel or localhost) for microphone access.
// AudioContext stays suspended until a user gesture — call init() from a click.

import { makePacket, type Packet } from "./protocol";

// ggwave ships as a WASM factory with no bundled types
/* eslint-disable @typescript-eslint/no-explicit-any */
let ggwave: any = null;
// CAREFUL: ggwave.init() returns 0 for the first instance on a page, which is
// falsy. Every check against this must be `=== null`, never a truthiness test —
// otherwise the first device to start silently never works.
let instance: number | null = null;
/* eslint-enable @typescript-eslint/no-explicit-any */

let audioCtx: AudioContext | null = null;
let mediaStream: MediaStream | null = null;
let processor: ScriptProcessorNode | null = null;
let analyser: AnalyserNode | null = null;
// MUST be held at module scope. A MediaStreamAudioSourceNode that nothing
// references gets garbage collected, and Chrome tears down the mic graph with
// it — no error, no warning, the meter just goes flat and nothing ever
// decodes. Keeping it in a local inside listen() is the bug that looks
// exactly like "the acoustic link doesn't receive".
let sourceNode: MediaStreamAudioSourceNode | null = null;
let isTransmitting = false;

// Both devices MUST use the same protocol. Hardcode it.
//
// Measured on this machine (9-byte packet, synthetic noise, 6 trials):
//
//   protocol          airtime   clean   +5%    +15%   +30%
//   AUDIBLE_NORMAL    1.83s     6/6     6/6    6/6    0/6   ← most robust
//   AUDIBLE_FAST      1.45s     6/6     6/6    4/6    0/6   ← default
//   AUDIBLE_FASTEST   1.07s     6/6     6/6    4/6    0/6
//   ULTRASOUND_FAST   1.45s     6/6     6/6    5/6    0/6
//
// If the room is loud, switch to AUDIBLE_NORMAL. It is the single most
// effective knob you have and it costs 0.4s of airtime.
//
// Switchable at runtime so the band can change mid-demo — but BOTH DEVICES
// MUST MATCH. A mismatch decodes nothing, silently.
export const BANDS = {
  AUDIBLE: "GGWAVE_PROTOCOL_AUDIBLE_FAST",
  ROBUST: "GGWAVE_PROTOCOL_AUDIBLE_NORMAL",
  ULTRASOUND: "GGWAVE_PROTOCOL_ULTRASOUND_FAST",
} as const;

export type Band = keyof typeof BANDS;

let band: Band = "AUDIBLE";

// ggwave's own 1-100 scale. This no longer sets the output level — the
// waveform is peak-normalised below — but it keeps the synthesis working in a
// sane part of its range before we scale it.
const VOLUME = 50;

// Target peak amplitude for playback, 0-1.
//
// Measured on a 9-byte packet: ggwave at volume 15 peaks at 0.146, which is
// -16.7 dB below full scale — we were throwing away 85% of the speaker before
// the sound ever left the laptop. Normalising every packet to a fixed peak is
// better than raising the volume constant: it's ~6x louder, it's the same
// loudness whatever the payload, and it can't clip.
//
// 0.92 rather than 1.0 leaves headroom so the OS mixer or a speaker's own
// gain can't push it into clipping — a clipped FSK tone grows harmonics and
// decodes worse, so past this point louder is actively counterproductive.
const PEAK_TARGET = 0.92;

/** Airtime of the last packet played, for the on-screen codec readout. */
let lastAirtimeMs = 0;

// ggwave's own default is 3. 4 is what the reference web client ships —
// it makes the start-of-transmission marker harder to trigger on noise.
const SOUND_MARKER_THRESHOLD = 4;

// Mic frames. ggwave buffers internally so this does not have to equal
// samplesPerFrame (1024) — verified. Larger = fewer callbacks = fewer drops
// when the main thread is busy rendering.
const FRAME_SIZE = 4096;

// A single transmission can decode more than once. Swallow repeats.
const DEDUPE_MS = 4000;
let lastRaw = "";
let lastRawAt = 0;

function toFloat32(bytes: Int8Array): Float32Array {
  const out = new Float32Array(bytes.length / 4);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(i * 4, true);
  return out;
}

function toInt8(float32: Float32Array): Int8Array {
  const buf = new ArrayBuffer(float32.length * 4);
  const view = new DataView(buf);
  for (let i = 0; i < float32.length; i++) view.setFloat32(i * 4, float32[i], true);
  return new Int8Array(buf);
}

// ggwave's emscripten build calls require("fs"), which no browser bundler can
// resolve — so we don't bundle it. public/ggwave.js is vendored verbatim from
// node_modules/ggwave (refresh with `npm run vendor:ggwave`) and loaded as a
// plain script. The WASM is inlined in that file, so this is one request.
const GGWAVE_SRC = "/ggwave.js";

function loadGgwaveScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${GGWAVE_SRC}"]`)) return resolve();
    const el = document.createElement("script");
    el.src = GGWAVE_SRC;
    el.async = true;
    el.onload = () => resolve();
    el.onerror = () => reject(new Error("could not load ggwave.js"));
    document.head.appendChild(el);
  });
}

export async function init(): Promise<void> {
  if (instance !== null) return;

  await loadGgwaveScript();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const factory = (window as any).ggwave_factory;
  if (!factory) throw new Error("ggwave failed to initialise");
  ggwave = await factory();
  ggwave.disableLog?.(); // the WASM build printf()s on every encode

  // Do NOT force a sample rate: iOS picks its own and forcing it fails there.
  // ggwave resamples against its 48k base using the two rates below, so two
  // devices running at different rates still understand each other.
  audioCtx = new AudioContext();
  await audioCtx.resume(); // must be inside a user gesture

  const params = ggwave.getDefaultParameters();
  params.sampleRateInp = audioCtx.sampleRate;
  params.sampleRateOut = audioCtx.sampleRate;
  params.soundMarkerThreshold = SOUND_MARKER_THRESHOLD;
  instance = ggwave.init(params);
}

export function isReady(): boolean {
  return instance !== null && !!audioCtx;
}

export function isListening(): boolean {
  return !!processor;
}

export function isBusy(): boolean {
  return isTransmitting;
}

export function protocolName(): string {
  return BANDS[band].replace("GGWAVE_PROTOCOL_", "");
}

export function currentBand(): Band {
  return band;
}

/** Both devices must call this with the same value or nothing decodes. */
export function setBand(next: Band): void {
  band = next;
}

export function lastAirtime(): number {
  return lastAirtimeMs;
}

// One speaker, one channel. A relay, an auto-reply and a retransmit can all
// want it at the same moment; overlapping waveforms decode as nothing. Every
// transmission goes through this queue and plays in order.
let channel: Promise<unknown> = Promise.resolve();

function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const run = channel.then(job, job);
  channel = run.catch(() => {});
  return run;
}

function play(text: string, gateMic: boolean): Promise<void> {
  return enqueue(() => playNow(text, gateMic));
}

async function playNow(text: string, gateMic: boolean): Promise<void> {
  if (instance === null || !audioCtx) throw new Error("call init() first");

  if (gateMic) isTransmitting = true; // so we don't decode ourselves

  try {
    const waveform = ggwave.encode(
      instance,
      text,
      ggwave.ProtocolId[BANDS[band]],
      VOLUME
    );

    const samples = toFloat32(waveform);

    // Scale to the loudest level that can't clip. Peak, not RMS: this is a
    // multi-tone signal with a high crest factor, so the peak is what limits
    // us, and squashing the crest with a limiter would add harmonics the
    // decoder has to fight.
    let peak = 0;
    for (let i = 0; i < samples.length; i++) {
      const a = Math.abs(samples[i]);
      if (a > peak) peak = a;
    }
    if (peak > 0) {
      const gain = PEAK_TARGET / peak;
      for (let i = 0; i < samples.length; i++) samples[i] *= gain;
    }
    const buffer = audioCtx.createBuffer(1, samples.length, audioCtx.sampleRate);
    buffer.getChannelData(0).set(samples);

    const src = audioCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(audioCtx.destination);

    const durationMs = (samples.length / audioCtx.sampleRate) * 1000;
    lastAirtimeMs = Math.round(durationMs);

    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      src.onended = finish;
      // Watchdog. If the context stalls, onended never fires, this promise
      // never resolves, and the mic gate below stays shut for the rest of the
      // session — the device would stop receiving with nothing on screen to
      // explain why. Never let playback hang the receiver.
      setTimeout(finish, durationMs + 1500);
      src.start();
    });

    // let the room settle before listening again
    if (gateMic) await new Promise((r) => setTimeout(r, 300));
  } finally {
    if (gateMic) isTransmitting = false;
  }
}

export function transmit(text: string): Promise<void> {
  return play(text, true);
}

/**
 * Diagnostic, not part of the demo path: play a packet WITHOUT gating the mic,
 * so this device should hear itself through its own speaker.
 *
 * If a packet lands, the whole chain works and any failure between two devices
 * is volume, distance, or room noise. If nothing lands, the fault is local —
 * mic permission, a dead audio graph, or the wrong protocol.
 */
export function selfTest(text = "S4|C2|MED"): Promise<void> {
  return play(text, false);
}

export async function listen(onPacket: (p: Packet) => void): Promise<void> {
  if (instance === null || !audioCtx) throw new Error("call init() first");
  if (processor) return; // already listening — don't stack a second graph

  mediaStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: false, // these three MUST be off —
      noiseSuppression: false, // browser audio processing destroys
      autoGainControl: false, // the tones we're listening for
    },
  });

  // Chrome can suspend the context again after a permission prompt.
  if (audioCtx.state !== "running") await audioCtx.resume();

  sourceNode = audioCtx.createMediaStreamSource(mediaStream);

  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 512;
  analyser.smoothingTimeConstant = 0.6;
  sourceNode.connect(analyser);

  // ScriptProcessor is deprecated but works everywhere and is fine tonight.
  processor = audioCtx.createScriptProcessor(FRAME_SIZE, 1, 1);

  processor.onaudioprocess = (e) => {
    if (isTransmitting) return;

    let result: Uint8Array | null = null;
    try {
      const input = e.inputBuffer.getChannelData(0);
      result = ggwave.decode(instance, toInt8(input));
    } catch {
      return; // a garbled frame is signal loss, not a crash
    }

    if (!result || result.length === 0) return;

    const raw = new TextDecoder().decode(result).trim();
    if (!raw) return;

    const now = Date.now();
    if (raw === lastRaw && now - lastRawAt < DEDUPE_MS) return;
    lastRaw = raw;
    lastRawAt = now;

    onPacket(makePacket(raw, now));
  };

  sourceNode.connect(processor);
  processor.connect(audioCtx.destination); // required for the callback to fire
}

// 0-1 mic level, for the on-screen visualizer.
// This is what proves to a judge that something real is happening.
export function getLevel(): number {
  if (!analyser) return 0;
  const data = new Uint8Array(analyser.frequencyBinCount);
  analyser.getByteFrequencyData(data);
  const sum = data.reduce((a, b) => a + b, 0);
  return Math.min(1, sum / data.length / 128);
}

/** Full spectrum, 0-1 per bin. Lane C draws the bars from this. */
export function getSpectrum(bins = 48): number[] {
  if (!analyser) return new Array(bins).fill(0);
  const data = new Uint8Array(analyser.frequencyBinCount);
  analyser.getByteFrequencyData(data);

  // ggwave audible lives roughly 1.5–5 kHz — show that band, not 0–24 kHz
  // of mostly-empty spectrum. Makes the meter move when it should.
  const nyquist = (audioCtx?.sampleRate ?? 48000) / 2;
  const lo = Math.floor((1200 / nyquist) * data.length);
  const hi = Math.ceil((6000 / nyquist) * data.length);
  const width = Math.max(1, Math.floor((hi - lo) / bins));

  const out: number[] = [];
  for (let i = 0; i < bins; i++) {
    let sum = 0;
    for (let j = 0; j < width; j++) sum += data[lo + i * width + j] ?? 0;
    out.push(Math.min(1, sum / width / 200));
  }
  return out;
}

export function stop(): void {
  if (processor) processor.onaudioprocess = null;
  processor?.disconnect();
  analyser?.disconnect();
  sourceNode?.disconnect();
  mediaStream?.getTracks().forEach((t) => t.stop());
  processor = null;
  analyser = null;
  sourceNode = null;
  mediaStream = null;
}
