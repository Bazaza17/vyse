// lib/reason.ts
// Server-only. The Anthropic calls behind /api/agent.
//
// This is the ENHANCEMENT path. If anything here fails — no key, no network,
// bad output — the client falls back to the code tables in lib/protocol.ts.
// Keep it that way.

import Anthropic from "@anthropic-ai/sdk";
import {
  MAX_PACKET_CHARS,
  SEVERITY,
  STATUS,
  VERBS,
  isWellFormed,
  sanitizePacket,
  type SituationEntry,
} from "./protocol";

// Opus 5 at low effort. If latency hurts in the room, drop to
// "claude-sonnet-5" or "claude-haiku-4-5" — the packet grammar is
// simple enough that a smaller model holds up fine.
const MODEL = "claude-opus-5";

let client: Anthropic | null = null;
function getClient(): Anthropic | null {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  client ??= new Anthropic();
  return client;
}

const CODEBOOK = `
PACKET GRAMMAR — 2 to 4 fields joined by "|", uppercase A-Z and 0-9 only.
Hard ceiling ${MAX_PACKET_CHARS} characters. No JSON, no spaces, no lowercase.

SECTORS (compass): N, NE, E, SE, S, SW, W, NW
CASUALTIES: C<number>, e.g. C2 (C0 = none)
STATUS: ${Object.entries(STATUS)
  .map(([k, v]) => `${k}=${v}`)
  .join("; ")}
SEVERITY: ${Object.entries(SEVERITY)
  .map(([k, v]) => `${k}=${v}`)
  .join("; ")}
VERBS: ${Object.entries(VERBS)
  .map(([k, v]) => `${k}=${v}`)
  .join("; ")}

Examples:
N|C2|MED     north sector, 2 casualties, medical needed
E|CLR|0      east sector clear, no casualties
SW|FIRE|H    southwest sector, fire, high severity
CMD|NE|GO    command: proceed to the northeast
REQ|SITREP   request a situation report
ACK|W        acknowledged, west sector
`.trim();

function situationBlock(situation: SituationEntry[]): string {
  if (!situation.length) return "(nothing known yet)";
  return situation
    .map(
      (e) =>
        `${e.sector}: ${e.status}` +
        (e.severity ? `, ${e.severity} severity` : "") +
        (e.casualties !== null ? `, ${e.casualties} casualties` : "") +
        ` [${e.source}]`
    )
    .join("\n");
}

function callOptions(system: string, user: string) {
  return {
    model: MODEL,
    // Thinking is ON BY DEFAULT on Opus 5 and counts against max_tokens. At
    // 400 the reasoning could consume the entire budget and the response came
    // back with no text at all — which looked like "the agent is broken"
    // rather than "the ceiling is too low". Headroom is cheap; these outputs
    // are one packet or one sentence.
    max_tokens: 2000,
    // Small, well-specified task — low effort keeps the round trip short.
    output_config: { effort: "low" as const },
    system,
    messages: [{ role: "user" as const, content: user }],
  };
}

/**
 * One call, with an automatic fallback model.
 *
 * Opus 5 runs safety classifiers that can decline a request outright — HTTP
 * 200, `stop_reason: "refusal"`, empty content. A mass-casualty incident
 * report is exactly the kind of benign-but-adjacent material that trips them,
 * and it did: every expand call came back refused. `fallbacks: "default"` has
 * the API re-run a declined request on another model server-side, routed by
 * refusal category, so one round trip still returns an answer.
 */
async function ask(
  system: string,
  user: string
): Promise<{ text: string; refused: boolean }> {
  const api = getClient();
  if (!api) return { text: "", refused: false };

  const res = await api.beta.messages.create({
    ...callOptions(system, user),
    betas: ["server-side-fallback-2026-07-01"],
    // Not typed in this SDK version yet; the wire format is a bare string.
    fallbacks: "default",
  } as unknown as Anthropic.Beta.Messages.MessageCreateParamsNonStreaming);

  const text = res.content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();

  if (res.stop_reason === "refusal") {
    console.warn(
      "[agent] refused after fallback; category=",
      (res as { stop_details?: { category?: string } }).stop_details?.category
    );
    return { text: "", refused: true };
  }
  return { text, refused: false };
}

/** situation → packet. Returns null on any failure; caller falls back. */
export async function reasonCompress(
  role: string,
  callsign: string,
  situation: SituationEntry[],
  intent: string
): Promise<string | null> {
  const api = getClient();
  if (!api) return null;

  const system = `You are the radio operator for ${callsign}, a ${role} unit in a disaster response with no working network. Your only link is sound, and it moves about 10 bytes per second — so you speak in codes.

${CODEBOOK}

Compress the operator's intent into ONE packet. Output the packet and nothing else: no quotes, no explanation, no code fences.

Never invent a casualty count. Include C<n> only when the operator gave an actual number — "a few", "several", "a bunch" are not numbers, and a made-up count sends responders to the wrong scale of incident.`;

  const user = `What this unit already knows:
${situationBlock(situation)}

Operator's intent: ${intent}

Packet:`;

  const { text } = await ask(system, user);
  const packet = sanitizePacket(text);
  return isWellFormed(packet) ? packet : null;
}

/** packet → meaning + optional reply. Returns null on any failure. */
export async function reasonExpand(
  role: string,
  callsign: string,
  situation: SituationEntry[],
  packet: string
): Promise<{ meaning: string; reply: string | null } | null> {
  const api = getClient();
  if (!api) return null;

  const system = `You are the radio operator for ${callsign}, a ${role} unit in a disaster response with no working network. A packet just arrived over the acoustic link.

${CODEBOOK}

Expand it into meaning, then decide whether to answer. Reply rules:
- Never reply to a packet containing ACK. That loops forever.
- A command unit tasks field units (CMD|S4|GO). A field unit acknowledges orders and reports.
- Answer REQ|SITREP with your own most recent status as a packet.
- If nothing needs saying, reply with null.

Respond with exactly this JSON and nothing else:
{"meaning": "<one plain-language sentence>", "reply": "<packet or null>"}`;

  const user = `What this unit already knows:
${situationBlock(situation)}

Packet received: ${packet}

JSON:`;

  const { text: raw } = await ask(system, user);
  if (!raw) return null;

  let parsed: { meaning?: unknown; reply?: unknown } = {};
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start !== -1 && end > start) {
    try {
      parsed = JSON.parse(raw.slice(start, end + 1));
    } catch {
      // fall through to the plain-prose path below
    }
  }

  // If it answered in prose instead of JSON, that prose is still a perfectly
  // good expansion. Losing the reply is a smaller failure than dropping to the
  // code tables for a packet the model already understood.
  if (typeof parsed.meaning !== "string" || !parsed.meaning.trim()) {
    const prose = raw.replace(/```[a-z]*|```/g, "").trim();
    if (prose && prose.length < 400 && !prose.startsWith("{")) {
      return { meaning: prose.split("\n")[0].trim(), reply: null };
    }
    console.warn("[agent] expand output unparseable:", raw.slice(0, 200));
    return null;
  }

  const replyRaw = typeof parsed.reply === "string" ? sanitizePacket(parsed.reply) : "";
  return {
    meaning: parsed.meaning.trim(),
    reply: replyRaw && isWellFormed(replyRaw) ? replyRaw : null,
  };
}
