// lib/agent.ts
// Lane B owns this. The agent is the compression layer:
//   situation → 9 bytes over the air → situation.
//
// HARD RULE: the code-table path below is the BASE path. It runs with no
// network, and it is what ships if the API is unreachable. The Anthropic
// call is an enhancement layered on top, with a 3.5s leash.

import {
  STATUS,
  SEVERITY,
  buildPacket,
  describePacket,
  isWellFormed,
  makePacket,
  mergeSituation,
  parsePacket,
  sanitizePacket,
  toSituationEntry,
  type AgentState,
  type Packet,
  type SituationEntry,
  type StatusCode,
} from "./protocol";

export type ExpandResult = {
  meaning: string; // one plain-language line
  situation: SituationEntry[]; // merged state
  reply: string | null; // packet to transmit back, or null
  source: "agent" | "tables"; // which path produced this — shown in the UI
};

export type CompressResult = {
  /** null when neither the agent nor the tables could represent the intent. */
  packet: string | null;
  source: "agent" | "tables";
};

const API_TIMEOUT_MS = 3500;

/**
 * Ask the server-side agent. Returns null fast — and without a network
 * round trip at all in airplane mode — so the caller falls back cleanly.
 */
async function ask<T>(body: unknown): Promise<T | null> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return null;

  try {
    const res = await fetch("/api/agent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null; // offline, timed out, no key — all the same to us
  }
}

// ------------------------------------------------------- compress (tables)

// Order matters — first match wins. Note "casualt" is deliberately NOT a MED
// trigger: "no casualties" would then read as "medical assistance required",
// which is the opposite of what the operator said. Counts are parsed separately.
const STATUS_KEYWORDS: [RegExp, StatusCode][] = [
  [/\b(medic|injur|wound|hurt|bleed|triage|ems|ambulance)/i, "MED"],
  [/\b(fire|burn|smoke|flame)/i, "FIRE"],
  [/\b(trap|pinned|buried|stuck|collapse|under\s+(the\s+)?rubble)/i, "TRAP"],
  [/\b(evac|evacuat|moving\s+out|relocat)/i, "EVAC"],
  [/\b(block|impass|debris|obstruct|road\s+out|bridge)/i, "BLK"],
  [/\b(hazmat|hazard|chemical|gas\b|fuel|toxic|spill|fumes)/i, "HAZ"],
  [/\b(clear|cleared|secure|all\s+good|nothing|empty|no\s+one)/i, "CLR"],
];

function sectorFrom(text: string): string | null {
  const m = text.match(/\bs(?:ector)?\s*([1-8])\b/i);
  return m ? `S${m[1]}` : null;
}

function casualtiesFrom(text: string): number | null {
  const m =
    text.match(/\b(\d{1,3})\s*(?:casualt|injur|victim|wounded|down|people|persons?)/i) ??
    text.match(/\bc(\d{1,3})\b/i);
  if (m) return Math.min(999, Number(m[1]));
  if (/\bno\s+(casualt|injur|victim)/i.test(text)) return 0;
  return null;
}

function severityFrom(text: string): "L" | "M" | "H" | null {
  if (/\b(critical|severe|urgent|high|mass|major|immediate)/i.test(text)) return "H";
  if (/\b(moderate|medium|stable)/i.test(text)) return "M";
  if (/\b(minor|low|light|slow)/i.test(text)) return "L";
  return null;
}

/**
 * Freeform intent → wire packet, using nothing but string matching.
 *
 * Returns null when it cannot honestly represent the intent. Transmitting a
 * confident guess is the worst outcome here: the operator believes they said
 * one thing, the far end acts on another, and it looks like a decode failure.
 * Silence with an explanation beats a wrong packet on the air.
 */
export function fallbackCompress(state: AgentState, intent: string): string | null {
  const text = intent.trim();
  if (!text) return null;

  const sector = sectorFrom(text);

  // verbs first — they change the whole shape of the packet
  // "Request situation report" is a shipped preset — it must match here.
  if (
    /\b(sit\s?rep|situation\s+report|status\s+report|report\s+in|what.?s\s+your\s+status)/i.test(
      text
    )
  ) {
    return "REQ|SITREP";
  }
  if (/\b(acknowledg|ack\b|copy\s+that|roger|wilco)/i.test(text)) {
    return buildPacket(["ACK", sector ?? "ALL"]);
  }
  if (/\b(hold|stand\s?by|stay\s+put|do\s+not\s+advance)/i.test(text)) {
    return buildPacket(["CMD", sector, "HOLD"]);
  }
  if (/\b(proceed|move\s+in|go\s+to|advance|dispatch|send\s+(a\s+)?(team|unit))/i.test(text)) {
    return buildPacket(["CMD", sector, "GO"]);
  }

  const status = STATUS_KEYWORDS.find(([re]) => re.test(text))?.[1] ?? null;
  const casualties = casualtiesFrom(text);
  const severity = severityFrom(text);

  // A report is only meaningful with a location. "three injured somewhere" is
  // not a packet — it's a question for the operator.
  if (!sector) return null;

  const packet = buildPacket([
    sector,
    casualties !== null ? `C${casualties}` : null,
    status,
    severity,
  ]);

  // Grammar needs 2–4 fields. A bare "S6" would go out as one.
  return isWellFormed(packet) ? packet : null;
}

// --------------------------------------------------------- expand (tables)

/**
 * Should we chirp back, and with what?
 *
 * Loop safety: never auto-reply to an ACK. Two devices that both answer
 * every packet will ping-pong until the batteries die, on stage.
 */
export function fallbackReply(state: AgentState, packet: Packet): string | null {
  const p = parsePacket(packet);
  if (p.verbs.includes("ACK")) return null;

  if (p.verbs.includes("REQ") || p.verbs.includes("SITREP")) {
    const latest = [...state.situation].sort((a, b) => b.at - a.at)[0];
    if (!latest) return "ACK|SITREP";
    const code = (Object.keys(STATUS) as StatusCode[]).find(
      (k) => STATUS[k] === latest.status
    );
    return buildPacket([
      latest.sector,
      latest.casualties !== null ? `C${latest.casualties}` : null,
      code ?? "CLR",
    ]);
  }

  if (p.verbs.includes("CMD")) {
    // a field unit acknowledges orders; command doesn't take them
    return state.role === "field" ? buildPacket(["ACK", p.sector ?? "ALL"]) : null;
  }

  // an incident report. Command tasks it; a peer field unit just acknowledges.
  if (p.status && p.status !== "CLR" && p.sector) {
    return state.role === "command"
      ? buildPacket(["CMD", p.sector, "GO"])
      : buildPacket(["ACK", p.sector]);
  }

  if (p.sector) return buildPacket(["ACK", p.sector]);
  return null;
}

export function fallbackExpand(state: AgentState, packet: Packet): ExpandResult {
  return {
    meaning: describePacket(packet),
    situation: mergeSituation(state.situation, toSituationEntry(packet, "acoustic")),
    reply: fallbackReply(state, packet),
    source: "tables",
  };
}

// ------------------------------------------------------------ public API

/** situation → packet. Returns ≤24 chars matching the grammar, or null. */
export async function compress(
  state: AgentState,
  intent: string
): Promise<CompressResult> {
  const fallback = fallbackCompress(state, intent);

  const res = await ask<{ packet?: string }>({
    mode: "compress",
    role: state.role,
    callsign: state.callsign,
    situation: state.situation,
    intent,
  });

  const candidate = res?.packet ? sanitizePacket(res.packet) : "";
  if (candidate && isWellFormed(candidate)) {
    return { packet: candidate, source: "agent" };
  }
  return { packet: fallback, source: "tables" };
}

/** packet → meaning + updated state + optional reply. */
export async function expand(
  state: AgentState,
  packet: Packet
): Promise<ExpandResult> {
  const fallback = fallbackExpand(state, packet);

  const res = await ask<{ meaning?: string; reply?: string | null }>({
    mode: "expand",
    role: state.role,
    callsign: state.callsign,
    situation: state.situation,
    packet: packet.raw,
  });

  if (!res?.meaning) return fallback;

  // The situation board is always merged from the tables — deterministic,
  // and it means a hallucinated field can't corrupt state.
  const replyRaw = res.reply ? sanitizePacket(res.reply) : "";
  const reply =
    replyRaw && isWellFormed(replyRaw) && !parsePacket(makePacket(packet.raw)).verbs.includes("ACK")
      ? replyRaw
      : fallback.reply;

  return {
    meaning: res.meaning.trim(),
    situation: fallback.situation,
    reply,
    source: "agent",
  };
}

/** What this device would say about its own report, for the TX log line. */
export function describeOutgoing(raw: string): string {
  return describePacket(makePacket(raw));
}

export { SEVERITY, STATUS };
