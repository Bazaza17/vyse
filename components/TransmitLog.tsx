"use client";

// components/TransmitLog.tsx
// Raw packet next to its expansion. That pairing is the pitch: nine bytes
// crossed the room, the agent turned it into a decision.

import type { LogEntry } from "@/lib/protocol";

/** LogEntry plus which path produced the meaning. Additive — protocol.ts is frozen. */
export type UiLogEntry = LogEntry & {
  source?: "agent" | "tables";
  confidence?: "clean" | "partial";
};

function clock(at: number): string {
  return new Date(at).toLocaleTimeString([], {
    hour12: false,
    minute: "2-digit",
    second: "2-digit",
  });
}

export default function TransmitLog({ entries }: { entries: UiLogEntry[] }) {
  if (!entries.length) {
    return (
      <div className="rounded-lg border border-dashed border-edge p-6 text-center text-sm text-dim">
        No traffic yet. Transmit, or wait for the other device.
      </div>
    );
  }

  return (
    <ol className="space-y-2">
      {entries.map((e, i) => {
        const tx = e.dir === "tx";
        return (
          <li
            key={`${e.at}-${i}`}
            className={`rounded-lg border bg-panel p-3 ${
              tx ? "border-signal/30" : "border-live/30"
            }`}
          >
            <div className="flex items-center gap-2 text-[11px] tracking-widest">
              <span className={tx ? "text-signal" : "text-live"}>
                {tx ? "▲ SENT" : "▼ HEARD"}
              </span>
              <span className="text-dim">{clock(e.at)}</span>
              {e.confidence === "partial" && (
                <span className="text-alert">PARTIAL</span>
              )}
              <span className="ml-auto text-dim">
                {e.source === "agent" ? "AGENT" : "CODE TABLE"}
              </span>
            </div>

            <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <code
                className={`rounded border px-2 py-1 text-lg font-bold tracking-[0.2em] ${
                  tx
                    ? "border-signal/40 bg-signal/10 text-signal"
                    : "border-live/40 bg-live/10 text-live"
                }`}
              >
                {e.raw}
              </code>
              <span className="text-xs text-dim">
                {new TextEncoder().encode(e.raw).length} bytes
              </span>
            </div>

            <p className="mt-2 text-sm leading-snug text-fg/90">{e.meaning}</p>
          </li>
        );
      })}
    </ol>
  );
}
