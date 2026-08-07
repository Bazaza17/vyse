"use client";

// components/Globe.tsx
// Slowly rotating wireframe globe with acoustic rings pulsing off it.
//
// Canvas rather than a 3D library: this page has to load on a venue wifi that
// is actively dying, and a globe dependency would be the heaviest thing we
// ship for something purely atmospheric. This is ~100 lines and no bytes on
// the wire beyond the bundle it's already in.

import { useEffect, useRef } from "react";

const LAT_LINES = 9;
const LON_LINES = 18;
const ROTATION_PER_MS = 0.00007;

/** Points on the sphere that emit rings, in radians. */
const EMITTERS = [
  { lat: 0.45, lon: 1.1 },
  { lat: -0.2, lon: 2.6 },
  { lat: 0.7, lon: 4.4 },
];

export default function Globe({ className = "" }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    const start = performance.now();

    const draw = (now: number) => {
      raf = requestAnimationFrame(draw);

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const cx = w / 2;
      const cy = h / 2;
      const r = Math.min(w, h) * 0.42;
      const t = still ? 0 : (now - start) * ROTATION_PER_MS;

      // Project a lat/lon on a sphere rotated by t. z < 0 is the far side.
      const project = (lat: number, lon: number) => {
        const x = Math.cos(lat) * Math.sin(lon + t);
        const y = Math.sin(lat);
        const z = Math.cos(lat) * Math.cos(lon + t);
        return { x: cx + x * r, y: cy - y * r, z };
      };

      const stroke = (z: number, base: number) => {
        // Far side dimmer — cheap depth without a depth buffer.
        const depth = (z + 1) / 2;
        ctx.strokeStyle = `rgba(255,176,32,${base * (0.15 + depth * 0.85)})`;
      };

      // latitude rings
      for (let i = 1; i < LAT_LINES; i++) {
        const lat = -Math.PI / 2 + (Math.PI * i) / LAT_LINES;
        ctx.beginPath();
        let prev: { x: number; y: number; z: number } | null = null;
        for (let s = 0; s <= 72; s++) {
          const p = project(lat, (s / 72) * Math.PI * 2);
          if (prev && Math.sign(prev.z) !== Math.sign(p.z)) ctx.stroke();
          if (!prev || Math.sign(prev.z) !== Math.sign(p.z)) {
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
          } else {
            ctx.lineTo(p.x, p.y);
          }
          stroke(p.z, 0.38);
          prev = p;
        }
        ctx.stroke();
      }

      // longitude arcs
      for (let i = 0; i < LON_LINES; i++) {
        const lon = (i / LON_LINES) * Math.PI * 2;
        ctx.beginPath();
        for (let s = 0; s <= 48; s++) {
          const lat = -Math.PI / 2 + (Math.PI * s) / 48;
          const p = project(lat, lon);
          if (s === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
          stroke(p.z, 0.3);
        }
        ctx.stroke();
      }

      // horizon
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255,176,32,0.55)";
      ctx.lineWidth = 1;
      ctx.stroke();

      // Acoustic rings. The whole product is a signal leaving a point and
      // being heard somewhere else — so that's what the ornament shows.
      EMITTERS.forEach((e, i) => {
        const p = project(e.lat, e.lon);
        if (p.z < 0) return;

        const phase = still ? 0.4 : (((now - start) / 2600 + i / EMITTERS.length) % 1);
        const ringR = phase * r * 0.55;
        const fade = (1 - phase) * (0.45 + p.z * 0.55);

        ctx.beginPath();
        ctx.arc(p.x, p.y, ringR, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(34,211,167,${fade * 0.9})`;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(34,211,167,${0.5 + p.z * 0.5})`;
        ctx.fill();
      });
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className={`pointer-events-none select-none ${className}`}
    />
  );
}
