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
 * Why the agent path is not being used, if it isn't. The fallback is silent by
 * design — but silence about a *misconfiguration* just costs you an evening.
 */
export type AgentStatus = "agent" | "offline" | "no_key" | "key_rejected" | "rate_limited";

let lastStatus: AgentStatus = "no_key";

export function agentStatus(): AgentStatus {
  return lastStatus;
}

/**
 * Ask the server-side agent. Returns null fast — and without a network
 * round trip at all in airplane mode — so the caller falls back cleanly.
 */
async function ask<T>(body: unknown): Promise<T | null> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    lastStatus = "offline";
    return null;
  }

  try {
    const res = await fetch("/api/agent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(API_TIMEOUT_MS),
    });
    if (!res.ok) {
      lastStatus = "offline";
      return null;
    }

    const json = (await res.json()) as T & { error?: string };
    if (json.error === "key_rejected") {
      lastStatus = "key_rejected";
      return null;
    }
    if (json.error === "rate_limited") {
      lastStatus = "rate_limited";
      return null;
    }
    if (json.error) {
      lastStatus = "no_key";
      return null;
    }

    lastStatus = "agent";
    return json;
  } catch {
    lastStatus = "offline"; // timed out or unreachable — the demo path
    return null;
  }
}

// ------------------------------------------------------- compress (tables)

// Order matters — first match wins. These run against text with negated
// casualty phrases scrubbed out, so "no casualties" can't trip the MED
// trigger and invert the operator's meaning, while "casualties in sector 2"
// still does.
const STATUS_KEYWORDS: [RegExp, StatusCode][] = [
  [/\b(medic|injur|wound|hurt|bleed|triage|ems|ambulance|casualt|help|assist)/i, "MED"],
  [/\b(fire|burn|smoke|flame)/i, "FIRE"],
  [/\b(trap|pinned|buried|stuck|collapse|under\s+(the\s+)?rubble)/i, "TRAP"],
  [/\b(evac|evacuat|moving\s+out|relocat)/i, "EVAC"],
  [/\b(block|impass|debris|obstruct|road\s+out|bridge)/i, "BLK"],
  [/\b(hazmat|hazard|chemical|gas\b|fuel|toxic|spill|fumes)/i, "HAZ"],
  [/\b(clear|cleared|secure|all\s+good|nothing|empty|no\s+one)/i, "CLR"],
];

const WORD_NUM: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};

/**
 * Operators say "the north side", "northeast", "NE", "south west corner".
 * Compound directions are tested first — "northeast" contains "north".
 */
const COMPASS: [RegExp, string][] = [
  [/\b(?:north[\s-]?east|ne)\b/i, "NE"],
  [/\b(?:north[\s-]?west|nw)\b/i, "NW"],
  [/\b(?:south[\s-]?east|se)\b/i, "SE"],
  [/\b(?:south[\s-]?west|sw)\b/i, "SW"],
  [/\b(?:north|n)\b/i, "N"],
  [/\b(?:south|s)\b/i, "S"],
  [/\b(?:east|e)\b/i, "E"],
  [/\b(?:west|w)\b/i, "W"],
];

function sectorFrom(text: string): string | null {
  return COMPASS.find(([re]) => re.test(text))?.[1] ?? null;
}

const NEGATED_CASUALTIES = /\b(?:no|zero|none|not?\s+any)\s+(?:casualt\w*|injur\w*|victim\w*|wounded|hurt)/i;

function casualtiesFrom(text: string): number | null {
  if (NEGATED_CASUALTIES.test(text)) return 0;

  const noun = "(?:casualt\\w*|injur\\w*|victim\\w*|wounded|down|people|persons?|civilians?)";
  const digits = text.match(new RegExp(`\\b(\\d{1,3})\\s*${noun}`, "i"));
  if (digits) return Math.min(999, Number(digits[1]));

  const words = text.match(new RegExp(`\\b(${Object.keys(WORD_NUM).join("|")})\\s*${noun}`, "i"));
  if (words) return WORD_NUM[words[1].toLowerCase()];

  const explicit = text.match(/\bc(\d{1,3})\b/i);
  if (explicit) return Math.min(999, Number(explicit[1]));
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

  const scrubbed = text.replace(NEGATED_CASUALTIES, " ");
  const status = STATUS_KEYWORDS.find(([re]) => re.test(scrubbed))?.[1] ?? null;
  const casualties = casualtiesFrom(text);
  const severity = severityFrom(text);

  // A report needs a location. If the operator didn't name one, carry over the
  // sector they last reported on — same as saying "same location" on a radio.
  // Only guess when there's something to report; a bare unrecognised phrase
  // still fails loudly rather than inventing a packet.
  const carried =
    sector ??
    (status || casualties !== null
      ? ([...state.situation].sort((a, b) => b.at - a.at)[0]?.sector ?? null)
      : null);

  if (!carried) return null;

  const packet = buildPacket([
    carried,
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
