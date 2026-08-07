// lib/protocol.ts
// SHARED CONTRACT — all three lanes import this. Do not change unprompted.
// Every byte here costs ~100ms of airtime. See CONTRACTS.md.

export const MAX_PACKET_CHARS = 24;

// Compass points, not "S1..S8". Numbered sectors are invented jargon: nobody
// hearing "sector 4" knows where that is without a legend, and on stage it
// reads as made up. Everyone already knows where north is. Same eight values,
// same byte budget, no explanation required.
export const SECTORS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;

export const SECTOR_LABEL: Record<string, string> = {
  N: "north",
  NE: "northeast",
  E: "east",
  SE: "southeast",
  S: "south",
  SW: "southwest",
  W: "west",
  NW: "northwest",
};

const SECTOR_RE = /^(?:N|NE|E|SE|S|SW|W|NW)$/;

export const STATUS = {
  CLR: "clear, no further action needed",
  MED: "medical assistance required",
  FIRE: "active fire",
  TRAP: "persons trapped",
  EVAC: "evacuation in progress",
  BLK: "route blocked / impassable",
  HAZ: "hazardous material present",
} as const;

export const SEVERITY = { L: "low", M: "medium", H: "high" } as const;

export const VERBS = {
  CMD: "command directive",
  REQ: "request",
  ACK: "acknowledgement",
  SITREP: "situation report",
  GO: "proceed",
  HOLD: "hold position",
} as const;

export type StatusCode = keyof typeof STATUS;
export type SeverityCode = keyof typeof SEVERITY;
export type VerbCode = keyof typeof VERBS;

// ---------------------------------------------------------------- types

export type Packet = {
  raw: string; // exactly what crossed the air
  fields: string[]; // split on |
  receivedAt: number; // Date.now()
  confidence: "clean" | "partial";
};

export type SituationEntry = {
  sector: string;
  status: string; // expanded, human-readable
  severity: "low" | "medium" | "high" | null;
  casualties: number | null;
  source: "local" | "acoustic";
  at: number;
};

export type LogEntry = {
  dir: "tx" | "rx";
  raw: string; // the packet
  meaning: string; // agent's expansion, plain language
  at: number;
};

export type AgentState = {
  role: "field" | "command";
  callsign: string; // e.g. "UNIT-2"
  situation: SituationEntry[];
  log: LogEntry[];
};

// ---------------------------------------------------------------- grammar

/** Force any string into the wire alphabet. Never throws. */
export function sanitizePacket(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9|]/g, "")
    .replace(/\|{2,}/g, "|")
    .replace(/^\||\|$/g, "")
    .slice(0, MAX_PACKET_CHARS);
}

/** Grammar check only — says nothing about whether the codes are known. */
export function isWellFormed(raw: string): boolean {
  const p = raw.trim();
  if (!p || p.length > MAX_PACKET_CHARS) return false;
  const fields = p.split("|");
  if (fields.length < 2 || fields.length > 4) return false;
  return fields.every((f) => /^[A-Z0-9]{1,8}$/.test(f));
}

export function makePacket(raw: string, receivedAt = Date.now()): Packet {
  const clean = raw.trim();
  return {
    raw: clean,
    fields: clean.split("|"),
    receivedAt,
    confidence: isWellFormed(clean) ? "clean" : "partial",
  };
}

// ---------------------------------------------------------------- parsing
// Field order is NOT enforced. A garbled packet is signal loss, not an error:
// we read whatever fields we recognise and ignore the rest.

export type ParsedPacket = {
  sector: string | null;
  status: StatusCode | null;
  severity: SeverityCode | null;
  casualties: number | null;
  verbs: VerbCode[];
  /** Remaining relay hops, from an H<n> field. null when not a mesh packet. */
  hops: number | null;
  unknown: string[];
};

/** Mesh: H<n> is the time-to-live, decremented at each rebroadcast. */
const HOP_FIELD = /^H([0-9])$/;

export function hopsOf(raw: string): number | null {
  for (const f of raw.split("|")) {
    const m = f.trim().toUpperCase().match(HOP_FIELD);
    if (m) return Number(m[1]);
  }
  return null;
}

/** Strip the hop field — two relays of one report must compare as equal. */
export function withoutHops(raw: string): string {
  return raw
    .split("|")
    .filter((f) => !HOP_FIELD.test(f.trim().toUpperCase()))
    .join("|");
}

/**
 * Set the hop count, if the packet has room. Returns the packet unchanged
 * when adding a field would break the 4-field ceiling — a mesh header is
 * never worth dropping a field of actual meaning.
 */
export function setHops(raw: string, hops: number): string {
  const base = withoutHops(raw);
  if (hops <= 0) return base;
  const candidate = `${base}|H${hops}`;
  return isWellFormed(candidate) ? candidate : base;
}

export function parsePacket(packet: Packet): ParsedPacket {
  const out: ParsedPacket = {
    sector: null,
    status: null,
    severity: null,
    casualties: null,
    verbs: [],
    hops: null,
    unknown: [],
  };

  for (const field of packet.fields) {
    const f = field.trim().toUpperCase();
    if (!f) continue;

    if (HOP_FIELD.test(f)) {
      out.hops ??= Number(f.slice(1));
    } else if (SECTOR_RE.test(f)) {
      out.sector ??= f;
    } else if (f in STATUS) {
      out.status ??= f as StatusCode;
    } else if (f in VERBS) {
      out.verbs.push(f as VerbCode);
    } else if (f in SEVERITY) {
      out.severity ??= f as SeverityCode;
    } else if (/^C\d{1,3}$/.test(f)) {
      out.casualties ??= Number(f.slice(1));
    } else if (/^\d{1,3}$/.test(f)) {
      // bare number after a status — read it as a casualty count ("W|CLR|0")
      out.casualties ??= Number(f);
    } else {
      out.unknown.push(f);
    }
  }

  return out;
}

/**
 * Table-only expansion. This is the BASE PATH — it runs with no network.
 * The Anthropic call in lib/agent.ts is an enhancement on top of this.
 */
export function describePacket(packet: Packet): string {
  const p = parsePacket(packet);
  const parts: string[] = [];

  const where = p.sector ? `${SECTOR_LABEL[p.sector]} sector` : null;

  if (p.verbs.includes("REQ")) {
    parts.push(
      p.verbs.includes("SITREP")
        ? "Requesting a situation report"
        : `Request${where ? ` regarding ${where.toLowerCase()}` : ""}`
    );
  } else if (p.verbs.includes("ACK")) {
    parts.push(`Acknowledged${where ? ` — ${where.toLowerCase()}` : ""}`);
  } else if (p.verbs.includes("CMD")) {
    const hold = p.verbs.includes("HOLD");
    const action = hold ? "hold position" : p.verbs.includes("GO") ? "proceed" : "directive";
    const at = hold ? "at" : "to";
    parts.push(`Command: ${action}${where ? ` ${at} ${where.toLowerCase()}` : ""}`);
  } else if (p.verbs.includes("SITREP")) {
    parts.push(`Situation report${where ? ` for ${where.toLowerCase()}` : ""}`);
  } else if (where) {
    parts.push(where[0].toUpperCase() + where.slice(1));
  }

  if (p.status) {
    const sev = p.severity ? `, ${SEVERITY[p.severity]} severity` : "";
    parts.push(`${STATUS[p.status]}${sev}`);
  } else if (p.severity) {
    parts.push(`${SEVERITY[p.severity]} severity`);
  }

  if (p.casualties !== null) {
    parts.push(
      p.casualties === 0
        ? "no casualties"
        : `${p.casualties} casualt${p.casualties === 1 ? "y" : "ies"}`
    );
  }

  if (p.unknown.length) parts.push(`unrecognised: ${p.unknown.join(", ")}`);
  if (!parts.length) return `Unreadable transmission: ${packet.raw}`;

  const line = parts.join(" — ");
  return line.charAt(0).toUpperCase() + line.slice(1) + ".";
}

/** Packet → a situation row, or null if there is nothing locatable in it. */
export function toSituationEntry(
  packet: Packet,
  source: "local" | "acoustic"
): SituationEntry | null {
  const p = parsePacket(packet);
  if (!p.sector) return null;

  // A directive or an acknowledgement is not a situation. "Proceed to sector
  // 2" says nothing about what is happening in sector 2, and writing it onto
  // the board overwrites something that did.
  if (!p.status && p.casualties === null) return null;

  return {
    sector: p.sector,
    status: p.status ? STATUS[p.status] : "casualties reported",
    severity: p.severity ? SEVERITY[p.severity] : null,
    casualties: p.casualties,
    source,
    at: packet.receivedAt,
  };
}

/** Newest report for a sector wins. Keeps the board sorted by sector id. */
export function mergeSituation(
  existing: SituationEntry[],
  incoming: SituationEntry | null
): SituationEntry[] {
  if (!incoming) return existing;
  const rest = existing.filter((e) => e.sector !== incoming.sector);
  return [...rest, incoming].sort((a, b) => a.sector.localeCompare(b.sector));
}

/** Build a wire packet from parts, dropping detail until it fits the ceiling. */
export function buildPacket(parts: (string | null | undefined)[]): string {
  const fields = parts.filter((p): p is string => !!p);
  for (let drop = 0; drop < fields.length; drop++) {
    // drop from the tail — trailing fields are the least critical (severity, count)
    const candidate = fields.slice(0, fields.length - drop).join("|");
    if (candidate.length <= MAX_PACKET_CHARS) return sanitizePacket(candidate);
  }
  return sanitizePacket(fields[0] ?? "");
}
