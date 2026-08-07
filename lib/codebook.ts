// lib/codebook.ts
// The agents shorten their own protocol as they go.
//
// The idea: once both devices have provably seen a packet body, neither of
// them needs to spend airtime on it again — they can refer to it by a short
// code instead. "S4|C2|MED|H" is 12 bytes and 1.8 seconds of tone. "R|K7" is
// 4 bytes and about half a second.
//
// The hard part in any negotiated-compression scheme is agreeing on the code
// without spending more airtime than you save, and without the two sides ever
// disagreeing about what a code means. Two properties make it safe here:
//
//   1. The code is DERIVED from the body, not assigned. Both devices compute
//      the same code from the same bytes with no negotiation packet at all.
//   2. A code is only ever USED after the body has been acknowledged. The ACK
//      from the link layer is the proof that the far side holds the entry —
//      so an alias can never reference something the receiver hasn't learned.
//
// If a code does arrive unknown, it degrades like any other unrecognised
// packet: the receiver says so rather than guessing.

import { isWellFormed } from "./protocol";

/** Alias packets look like R|K7 — two fields, four characters. */
export const ALIAS_PREFIX = "R";

const ALIAS_RE = /^R\|([A-Z0-9]{2})$/;

/**
 * Deterministic 2-character code for a packet body. FNV-1a, base36.
 * Same bytes in, same code out, on every device — that is the whole trick.
 */
export function codeFor(body: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < body.length; i++) {
    h ^= body.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return (h % 1296).toString(36).toUpperCase().padStart(2, "0");
}

export function aliasFor(body: string): string {
  return `${ALIAS_PREFIX}|${codeFor(body)}`;
}

export function isAlias(raw: string): boolean {
  return ALIAS_RE.test(raw.trim().toUpperCase());
}

export function aliasCode(raw: string): string | null {
  return raw.trim().toUpperCase().match(ALIAS_RE)?.[1] ?? null;
}

// code -> full body. Per device, in memory, exactly like the situation board.
const entries = new Map<string, string>();

/**
 * Record a body both devices have provably seen. Returns true the first time
 * an entry is added, so the UI can announce that the protocol just shrank.
 */
export function learn(body: string): boolean {
  const clean = body.trim().toUpperCase();
  // Aliases and malformed packets are not worth an entry, and an alias of an
  // alias is a loop waiting to happen.
  if (!clean || isAlias(clean) || !isWellFormed(clean)) return false;

  const code = codeFor(clean);
  const existing = entries.get(code);
  if (existing === clean) return false;
  // A collision would make two situations share a code. Refuse the newcomer
  // and keep transmitting it in full — slower, but never wrong.
  if (existing && existing !== clean) return false;

  entries.set(code, clean);
  return true;
}

/** Full body for an alias packet, or null if this device never learned it. */
export function resolve(raw: string): string | null {
  const code = aliasCode(raw);
  return code ? (entries.get(code) ?? null) : null;
}

/** Is this body short-hand-able yet? */
export function knows(body: string): boolean {
  return entries.get(codeFor(body.trim().toUpperCase())) === body.trim().toUpperCase();
}

export function size(): number {
  return entries.size;
}

export function list(): { code: string; body: string }[] {
  return [...entries].map(([code, body]) => ({ code, body }));
}

export function reset(): void {
  entries.clear();
}
