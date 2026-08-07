"use client";

// components/OrdersPanel.tsx
// What a field unit is actually looking for.
//
// A field unit doesn't study a sector board — it waits to be told what to do,
// and it needs to answer. Everything else on their screen is context. So the
// current order gets the top of the page at a size you can read while holding
// the device at arm's length, with one action attached to it.

import { makePacket, parsePacket, describePacket } from "@/lib/protocol";
import type { UiLogEntry } from "./TransmitLog";

type Props = {
  log: UiLogEntry[];
  disabled?: boolean;
  onAcknowledge: (packet: string) => void;
};

/** The most recent directive heard from command, if it's still unanswered. */
function latestOrder(log: UiLogEntry[]) {
  for (const e of log) {
    const p = parsePacket(makePacket(e.raw));
    if (e.dir === "rx" && p.verbs.includes("CMD")) {
      // Answered already if we've since sent an ACK for the same sector.
      const answered = log.some(
        (x) =>
          x.dir === "tx" &&
          x.at > e.at &&
          parsePacket(makePacket(x.raw)).verbs.includes("ACK") &&
          parsePacket(makePacket(x.raw)).sector === p.sector
      );
      return { entry: e, sector: p.sector, answered };
    }
  }
  return null;
}

export default function OrdersPanel({ log, disabled, onAcknowledge }: Props) {
  const order = latestOrder(log);

  if (!order) {
    return (
      <section className="rounded-lg border border-dashed border-edge/70 p-6 text-center">
        <p className="text-[10px] tracking-[0.2em] text-dim">STANDING BY</p>
        <p className="mt-2 text-sm text-dim">
          No orders received. Report what you see below.
        </p>
      </section>
    );
  }

  const { entry, sector, answered } = order;

  return (
    <section
      aria-live="polite"
      className={`rounded-lg border-2 p-5 transition-colors duration-300 ${
        answered ? "border-edge bg-panel" : "border-signal bg-signal/10"
      }`}
    >
      <div className="flex items-center gap-2 text-[10px] tracking-[0.2em]">
        <span className={answered ? "text-dim" : "text-signal"}>
          {answered ? "LAST ORDER" : "▼ ORDER FROM COMMAND"}
        </span>
        <span className="ml-auto text-dim tabular-nums">
          {new Date(entry.at).toLocaleTimeString([], {
            hour12: false,
            minute: "2-digit",
            second: "2-digit",
          })}
        </span>
      </div>

      {/* Big enough to read across a room, which is the whole point. */}
      <p className="mt-3 text-2xl leading-tight text-fg sm:text-3xl">
        {describePacket(makePacket(entry.raw))}
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <code className="rounded border border-edge px-2 py-1 text-sm tracking-[0.2em] text-dim">
          {entry.raw}
        </code>

        {answered ? (
          <span className="text-sm tracking-[0.2em] text-live">ACKNOWLEDGED ✓</span>
        ) : (
          <button
            type="button"
            disabled={disabled || !sector}
            onClick={() => sector && onAcknowledge(`ACK|${sector}`)}
            className="min-h-12 rounded-md border-2 border-signal bg-signal/20 px-6 text-sm font-bold tracking-[0.2em] text-signal transition-colors duration-150 hover:bg-signal/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal disabled:opacity-40"
          >
            ACKNOWLEDGE
          </button>
        )}
      </div>
    </section>
  );
}
