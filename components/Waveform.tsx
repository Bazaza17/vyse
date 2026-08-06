"use client";

// components/Waveform.tsx
// The visualizer. On stage this is the proof that an invisible medium is
// carrying something real — it is not decoration, it is the demo.
//
// Owns its own rAF loop and draws to canvas, so a 60fps meter never triggers
// a React re-render.

import { useEffect, useRef } from "react";

type Props = {
  getSpectrum: () => number[];
  getLevel: () => number;
  /** Date.now() of the last packet that landed. Drives the flash. */
  pulseAt: number;
  transmitting: boolean;
  active: boolean;
};

const PULSE_MS = 1400;

export default function Waveform({
  getSpectrum,
  getLevel,
  pulseAt,
  transmitting,
  active,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // read through refs so the animation loop never restarts
  const pulseRef = useRef(pulseAt);
  const txRef = useRef(transmitting);
  const activeRef = useRef(active);

  useEffect(() => {
    pulseRef.current = pulseAt;
  }, [pulseAt]);
  useEffect(() => {
    txRef.current = transmitting;
  }, [transmitting]);
  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    const smoothed: number[] = [];

    const draw = () => {
      raf = requestAnimationFrame(draw);

      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const bars = Math.max(16, Math.min(56, Math.floor(w / 14)));
      const raw = activeRef.current ? getSpectrum() : [];
      const gap = 3;
      const bw = (w - gap * (bars - 1)) / bars;

      const sincePulse = Date.now() - pulseRef.current;
      const flash = sincePulse < PULSE_MS ? 1 - sincePulse / PULSE_MS : 0;

      const color = txRef.current
        ? "255,176,32" // amber while we're the one making noise
        : flash > 0
          ? "34,211,167"
          : "124,131,145";

      for (let i = 0; i < bars; i++) {
        // resample whatever the analyser gave us onto the bar count
        const src = raw.length
          ? raw[Math.floor((i / bars) * raw.length)] ?? 0
          : 0;

        // during TX the mic is gated, so show a synthetic sweep instead of a
        // dead meter — the device really is emitting, just not listening
        const value = txRef.current
          ? 0.35 + 0.5 * Math.abs(Math.sin(i * 0.45 + Date.now() / 90))
          : src;

        smoothed[i] = smoothed[i] === undefined ? value : smoothed[i] * 0.6 + value * 0.4;

        const bh = Math.max(2, smoothed[i] * h * 0.92);
        const x = i * (bw + gap);
        const y = (h - bh) / 2;

        ctx.fillStyle = `rgba(${color},${0.25 + smoothed[i] * 0.75})`;
        ctx.fillRect(x, y, bw, bh);
      }

      // overall mic level as a baseline bar — the simplest possible proof of
      // life, and the last thing to cut if the spectrum ever misbehaves
      const level = activeRef.current ? getLevel() : 0;
      ctx.fillStyle = `rgba(${color},0.9)`;
      ctx.fillRect(0, h - 2, Math.max(2, level * w), 2);

      if (flash > 0) {
        ctx.strokeStyle = `rgba(34,211,167,${flash * 0.8})`;
        ctx.lineWidth = 2;
        ctx.strokeRect(1, 1, w - 2, h - 2);
      }
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [getSpectrum, getLevel]);

  const label = transmitting
    ? "TRANSMITTING — MIC GATED"
    : active
      ? "LISTENING"
      : "IDLE";

  return (
    <div className="rounded-lg border border-edge bg-panel p-3">
      <div className="mb-2 flex items-center justify-between text-[11px] tracking-widest">
        <span
          className={
            transmitting
              ? "text-signal"
              : active
                ? "text-live pulse"
                : "text-dim"
          }
        >
          ● {label}
        </span>
        <span className="text-dim">ACOUSTIC 1.2–6 kHz</span>
      </div>
      <canvas ref={canvasRef} className="h-20 w-full sm:h-28" />
    </div>
  );
}
