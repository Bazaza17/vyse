"use client";

// components/TransmitLog.tsx
// Raw packet next to its expansion. That pairing is the pitch: nine bytes
// crossed the room, the agent turned it into a decision.

import type { LogEntry } from "@/lib/protocol";

/** LogEntry plus which path produced the meaning. Additive — protocol.ts is frozen. */
export type UiLogEntry = LogEntry & {
  id: string;
  source?: "agent" | "tables";
  confidence?: "clean" | "partial";
  /** What the operator actually typed, in bytes, before the agent compressed it. */
  intentBytes?: number;
  airtimeMs?: number;
  /** Link layer: did anything come back referencing this sector? */
  ack?: "pending" | "acked" | "failed";
  tries?: number;
  /** Carried for someone else, or heard back off a relay. */
  relay?: boolean;
  /** 'hit' = sent/received as a short code. 'learned' = a new entry exists. */
  codebook?: "hit" | "learned";
  /** Size of the full body this alias stands in for. */
  wasBytes?: number;
};

const ACK_LABEL: Record<string, { text: string; cls: string }> = {
  pending: { text: "AWAITING ACK", cls: "text-dim" },
  acked: { text: "ACK ✓", cls: "text-live" },
  failed: { text: "NO ACK — LOST", cls: "text-alert" },
};

export function packetBytes(raw: string): number {
  return new TextEncoder().encode(raw).length;
}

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
      {entries.map((e) => {
        const tx = e.dir === "tx";
        return (
          <li
            key={e.id}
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
              {e.relay && <span className="text-signal">⇄ MESH</span>}
              {e.codebook === "hit" && <span className="text-live">⌘ CODEBOOK</span>}
              {e.codebook === "learned" && (
                <span className="text-live">⌘ CODE AGREED</span>
              )}
              {e.ack && (
                <span className={ACK_LABEL[e.ack].cls}>
                  {ACK_LABEL[e.ack].text}
                  {e.tries && e.tries > 1 ? ` ·RESENT ×${e.tries - 1}` : ""}
                </span>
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
              {/* The codec, stated in numbers. This is the whole thesis:
                  a paragraph of intent became nine bytes of sound. */}
              <span className="text-xs text-dim">
                {e.wasBytes ? (
                  <>
                    <span className="text-fg/70">{e.wasBytes} B</span> body →{" "}
                    <span className="text-fg/70">{packetBytes(e.raw)} B</span> by code
                    {/* Bytes, explicitly — ggwave quantises payloads into
                        blocks, so 2.3x the bytes is only ~18% the airtime.
                        Never let this read as a speed claim. */}
                    <span className="text-live">
                      {" "}
                      · {(e.wasBytes / packetBytes(e.raw)).toFixed(1)}× fewer bytes
                    </span>
                  </>
                ) : e.intentBytes ? (
                  <>
                    <span className="text-fg/70">{e.intentBytes} B</span> intent →{" "}
                    <span className="text-fg/70">{packetBytes(e.raw)} B</span> on air
                    <span className="text-signal">
                      {" "}
                      · {Math.round(e.intentBytes / packetBytes(e.raw))}:1
                    </span>
                  </>
                ) : (
                  <>{packetBytes(e.raw)} B</>
                )}
                {e.airtimeMs ? ` · ${(e.airtimeMs / 1000).toFixed(1)}s air` : null}
              </span>
            </div>

            <p className="mt-2 text-sm leading-snug text-fg/90">{e.meaning}</p>
          </li>
        );
      })}
    </ol>
  );
}
