"use client";

// components/Composer.tsx
// Compose a packet instead of picking from a list of pre-written sentences.
//
// Hardcoded presets were arbitrary — five phrases with scattered sector
// numbers that didn't compose into anything and couldn't cover a situation
// nobody anticipated. Sector × action covers all 8 × 6 combinations with 14
// controls, and it never fails to produce a valid packet, which matters
// because the freeform path depends on the agent and the agent depends on a
// network this product is premised on not having.
//
// The packet preview updates as you click. That's the pitch, live: you watch
// meaning collapse into nine bytes before it ever hits the air.

import { useMemo, useState } from "react";
import {
  buildPacket,
  describePacket,
  makePacket,
  type AgentState,
  type StatusCode,
} from "@/lib/protocol";

type Props = {
  role: AgentState["role"];
  disabled?: boolean;
  onTransmit: (packet: string, meaning: string) => void;
};

/** Same layout as the board, so picking a sector maps onto reading one. */
const ROSE = ["NW", "N", "NE", "W", null, "E", "SW", "S", "SE"] as const;

const REPORTS: { code: StatusCode; label: string }[] = [
  { code: "CLR", label: "CLEAR" },
  { code: "MED", label: "MEDICAL" },
  { code: "FIRE", label: "FIRE" },
  { code: "TRAP", label: "TRAPPED" },
  { code: "BLK", label: "BLOCKED" },
  { code: "HAZ", label: "HAZMAT" },
  { code: "EVAC", label: "EVACUATING" },
];

const DIRECTIVES = [
  { key: "GO", label: "PROCEED" },
  { key: "HOLD", label: "HOLD" },
  { key: "ACK", label: "ACKNOWLEDGE" },
] as const;

const SEVERITIES = [
  { key: "L", label: "LOW" },
  { key: "M", label: "MED" },
  { key: "H", label: "HIGH" },
] as const;

/** Shared chip. One visual language for every choice in this panel. */
function Chip({
  active,
  children,
  onClick,
  disabled,
  wide,
}: {
  active: boolean;
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  wide?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      className={`min-h-11 rounded-md border px-3 text-sm tracking-wide transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal disabled:opacity-40 ${
        wide ? "flex-1" : ""
      } ${
        active
          ? "border-signal bg-signal/20 text-signal"
          : "border-edge bg-panel text-fg/70 hover:border-fg/30 hover:text-fg"
      }`}
    >
      {children}
    </button>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return (
    <span className="text-[10px] tracking-[0.2em] text-dim">{children}</span>
  );
}

export default function Composer({ role, disabled, onTransmit }: Props) {
  const [sector, setSector] = useState<string | null>(null);
  const [status, setStatus] = useState<StatusCode | null>(null);
  const [directive, setDirective] = useState<string | null>(null);
  const [casualties, setCasualties] = useState<number | null>(null);
  const [severity, setSeverity] = useState<string | null>(null);
  const [sitrep, setSitrep] = useState(false);

  const packet = useMemo(() => {
    if (sitrep) return "REQ|SITREP";
    if (role === "command" && directive) {
      if (directive === "ACK") return sector ? buildPacket(["ACK", sector]) : "";
      return sector ? buildPacket(["CMD", sector, directive]) : "";
    }
    if (!sector || !status) return "";
    return buildPacket([
      sector,
      casualties !== null ? `C${casualties}` : null,
      status,
      severity,
    ]);
  }, [sitrep, role, directive, sector, status, casualties, severity]);

  const meaning = packet ? describePacket(makePacket(packet)) : null;
  const bytes = packet ? new TextEncoder().encode(packet).length : 0;

  const reset = () => {
    setStatus(null);
    setDirective(null);
    setCasualties(null);
    setSeverity(null);
    setSitrep(false);
  };

  const fire = () => {
    if (!packet || disabled) return;
    onTransmit(packet, meaning ?? packet);
    reset();
  };

  const reporting = role === "field" || !directive;

  return (
    <div className="space-y-4 rounded-lg border border-edge bg-panel/40 p-4">
      {/* ---------------------------------------------------------- sector */}
      <div className="space-y-2">
        <Label>DIRECTION</Label>
        <div className="grid max-w-70 grid-cols-3 gap-2">
          {ROSE.map((s, i) =>
            s ? (
              <Chip
                key={s}
                active={sector === s}
                disabled={disabled}
                onClick={() => {
                  setSector(sector === s ? null : s);
                  setSitrep(false);
                }}
              >
                {s}
              </Chip>
            ) : (
              <div
                key={`hub-${i}`}
                aria-hidden="true"
                className="flex items-center justify-center text-[10px] tracking-[0.15em] text-dim/40"
              >
                HERE
              </div>
            )
          )}
        </div>
      </div>

      {/* ---------------------------------------------------------- action */}
      {role === "command" && (
        <div className="space-y-2">
          <Label>DIRECTIVE</Label>
          <div className="flex flex-wrap gap-2">
            {DIRECTIVES.map((d) => (
              <Chip
                key={d.key}
                active={directive === d.key}
                disabled={disabled}
                onClick={() => {
                  setDirective(directive === d.key ? null : d.key);
                  setStatus(null);
                  setSitrep(false);
                }}
              >
                {d.label}
              </Chip>
            ))}
          </div>
        </div>
      )}

      {reporting && (
        <div className="space-y-2">
          <Label>{role === "command" ? "OR REPORT" : "REPORT"}</Label>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {REPORTS.map((r) => (
              <Chip
                key={r.code}
                active={status === r.code}
                disabled={disabled}
                onClick={() => {
                  setStatus(status === r.code ? null : r.code);
                  setDirective(null);
                  setSitrep(false);
                }}
              >
                {r.label}
              </Chip>
            ))}
          </div>
        </div>
      )}

      {/* ------------------------------------------------------ qualifiers */}
      {reporting && status && (
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <div className="space-y-2">
            <Label>CASUALTIES</Label>
            <div className="flex items-center gap-2">
              <Chip
                active={false}
                disabled={disabled}
                onClick={() => setCasualties((c) => Math.max(0, (c ?? 0) - 1))}
              >
                −
              </Chip>
              <span className="min-w-10 text-center text-lg tabular-nums text-fg">
                {casualties ?? "—"}
              </span>
              <Chip
                active={false}
                disabled={disabled}
                onClick={() => setCasualties((c) => Math.min(99, (c ?? 0) + 1))}
              >
                +
              </Chip>
            </div>
          </div>

          <div className="space-y-2">
            <Label>SEVERITY</Label>
            <div className="flex gap-2">
              {SEVERITIES.map((s) => (
                <Chip
                  key={s.key}
                  active={severity === s.key}
                  disabled={disabled}
                  onClick={() => setSeverity(severity === s.key ? null : s.key)}
                >
                  {s.label}
                </Chip>
              ))}
            </div>
          </div>
        </div>
      )}

      <div>
        <Chip
          active={sitrep}
          disabled={disabled}
          onClick={() => {
            setSitrep(!sitrep);
            setStatus(null);
            setDirective(null);
          }}
        >
          REQUEST SITREP
        </Chip>
      </div>

      {/* --------------------------------------------------------- preview */}
      <div className="flex flex-wrap items-center gap-3 border-t border-edge pt-4">
        <div className="min-w-0 flex-1">
          <Label>ON AIR</Label>
          <div className="mt-1 flex flex-wrap items-baseline gap-3">
            <code
              className={`rounded border px-2 py-1 text-xl font-bold tracking-[0.2em] transition-colors duration-150 ${
                packet
                  ? "border-signal/50 bg-signal/10 text-signal"
                  : "border-dashed border-edge text-dim/50"
              }`}
            >
              {packet || "—"}
            </code>
            {packet && (
              <span className="text-xs tabular-nums text-dim">{bytes} B</span>
            )}
          </div>
          <p className="mt-2 min-h-5 text-sm leading-snug text-fg/70">
            {meaning ?? "Pick a sector and what's happening there."}
          </p>
        </div>

        <button
          type="button"
          onClick={fire}
          disabled={!packet || disabled}
          className="min-h-14 rounded-md border-2 border-signal bg-signal/20 px-8 text-base font-bold tracking-[0.2em] text-signal transition-colors duration-150 hover:bg-signal/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal disabled:border-edge disabled:bg-transparent disabled:text-dim/50"
        >
          TRANSMIT
        </button>
      </div>
    </div>
  );
}
