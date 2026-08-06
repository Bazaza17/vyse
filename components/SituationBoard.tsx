"use client";

// components/SituationBoard.tsx
// What this device believes about the world. Rows arriving over sound are
// marked — that's the point: knowledge crossed the room without a network.

import type { SituationEntry } from "@/lib/protocol";

const SEV_COLOR: Record<string, string> = {
  high: "text-alert",
  medium: "text-signal",
  low: "text-dim",
};

export default function SituationBoard({
  situation,
}: {
  situation: SituationEntry[];
}) {
  if (!situation.length) {
    return (
      <div className="rounded-lg border border-dashed border-edge p-6 text-center text-sm text-dim">
        Situation board empty.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-edge bg-panel">
      <table className="w-full text-left text-sm">
        <thead className="text-[11px] tracking-widest text-dim">
          <tr className="border-b border-edge">
            <th className="px-3 py-2">SECTOR</th>
            <th className="px-3 py-2">STATUS</th>
            <th className="px-3 py-2">SEV</th>
            <th className="px-3 py-2">CAS</th>
            <th className="px-3 py-2">VIA</th>
          </tr>
        </thead>
        <tbody>
          {situation.map((e) => (
            <tr key={e.sector} className="border-b border-edge/60 last:border-0">
              <td className="px-3 py-2 font-bold text-fg">{e.sector}</td>
              <td className="px-3 py-2 text-fg/85">{e.status}</td>
              <td className={`px-3 py-2 ${e.severity ? SEV_COLOR[e.severity] : "text-dim"}`}>
                {e.severity ? e.severity.toUpperCase() : "—"}
              </td>
              <td className="px-3 py-2 text-fg/85">
                {e.casualties === null ? "—" : e.casualties}
              </td>
              <td className="px-3 py-2">
                <span className={e.source === "acoustic" ? "text-live" : "text-dim"}>
                  {e.source === "acoustic" ? "SOUND" : "LOCAL"}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
