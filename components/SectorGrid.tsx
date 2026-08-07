"use client";

// components/SectorGrid.tsx
// The situation board, made legible from the back of a room.
//
// A table of text is unreadable on stage. Eight cells that light up — the same
// eight cells, on both devices, at the same moment — is the only way an
// audience actually sees a world model crossing the air.

import { STATUS, type SituationEntry } from "@/lib/protocol";

// Laid out where the directions actually are. A compass rose reads as a map
// at a glance; a row of eight boxes reads as a list you have to decode.
const ROSE = ["NW", "N", "NE", "W", null, "E", "SW", "S", "SE"] as const;

/** Expanded status text back to the tone it should be drawn in. */
const TONE: Record<string, { cell: string; text: string }> = {
  [STATUS.CLR]: { cell: "border-transparent bg-live/12", text: "text-live" },
  [STATUS.MED]: { cell: "border-transparent bg-signal/15", text: "text-signal" },
  [STATUS.FIRE]: { cell: "border-transparent bg-alert/15", text: "text-alert" },
  [STATUS.TRAP]: { cell: "border-transparent bg-alert/15", text: "text-alert" },
  [STATUS.EVAC]: { cell: "border-transparent bg-signal/15", text: "text-signal" },
  [STATUS.BLK]: { cell: "border-transparent bg-raised", text: "text-dim" },
  [STATUS.HAZ]: { cell: "border-transparent bg-alert/15", text: "text-alert" },
};

/** Shortest honest label that fits a cell. */
function shortStatus(status: string): string {
  const hit = (Object.entries(STATUS) as [string, string][]).find(([, v]) => v === status);
  if (hit) return hit[0];
  return status.length > 10 ? `${status.slice(0, 9)}…` : status;
}

export default function SectorGrid({
  situation,
  flashSector,
  tasked,
}: {
  situation: SituationEntry[];
  flashSector?: string | null;
  /** Sector -> directive label. A command unit that only issues orders has no
      status to show, and an empty board reads as a broken app rather than as
      "nobody has reported yet". */
  tasked?: Record<string, string>;
}) {
  const bySector = new Map(situation.map((e) => [e.sector, e]));

  const known = situation.length;

  return (
    <div className="grid grid-cols-3 gap-2">
      {ROSE.map((s, i) => {
        if (!s) {
          return (
            <div
              key={`hub-${i}`}
              className="flex flex-col items-center justify-center rounded-md p-2 text-center"
            >
              <span className="text-lg font-bold tabular-nums text-fg">{known}</span>
              <span className="text-[9px] tracking-[0.15em] text-dim">OF 8</span>
            </div>
          );
        }
        const e = bySector.get(s);
        const tone = e ? (TONE[e.status] ?? { cell: "border-transparent bg-raised", text: "text-fg" }) : null;
        const viaSound = e?.source === "acoustic";
        const flashing = flashSector === s;

        return (
          <div
            key={s}
            className={`relative rounded-md border p-2 transition-colors duration-500 ${
              e
                ? tone!.cell
                : tasked?.[s]
                  ? "border-transparent bg-signal/8"
                  : "border-transparent bg-panel/50"
            } ${flashing ? "ring-2 ring-live" : ""}`}
          >
            <div className="flex items-baseline justify-between">
              <span className={`text-lg font-bold ${e ? tone!.text : "text-dim/50"}`}>{s}</span>
              {e?.casualties ? (
                <span className="text-xs text-fg/70">
                  {e.casualties}
                  <span className="text-dim">cas</span>
                </span>
              ) : null}
            </div>

            <div className={`mt-1 text-[11px] tracking-wide ${e ? tone!.text : "text-dim/40"}`}>
              {e ? shortStatus(e.status) : (tasked?.[s] ?? "NO DATA")}
            </div>

            {!e && tasked?.[s] && (
              <div className="mt-1 text-[9px] tracking-widest text-signal">ISSUED</div>
            )}

            {e && (
              <div className="mt-1 flex items-center gap-1 text-[9px] tracking-widest">
                {/* The whole point: this cell was learned over sound. */}
                <span className={viaSound ? "text-live" : "text-dim"}>
                  {viaSound ? "◂ SOUND" : "LOCAL"}
                </span>
                {e.severity === "high" && <span className="text-alert">HIGH</span>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
