# VYSE — Protocol & Contracts

Everything that crosses a lane boundary. Lives in `lib/protocol.ts`.
Write it in the first 15 minutes, then all three lanes build in parallel.

---

## The bandwidth constraint

ggwave audible-fast moves ~8–16 bytes/sec. Every byte is ~100ms of
airtime. A 60-byte message takes 6 seconds and is far more likely to be
corrupted by room noise.

**Target: under 16 bytes. Hard ceiling: 24.**

This is why the agent compresses and expands. Design every packet as if
airtime were expensive, because it is.

---

## Packet grammar

```
FIELD|FIELD|FIELD
```

- Uppercase A–Z and 0–9 only
- `|` is the only delimiter
- No spaces, no lowercase, no punctuation
- 2–4 fields

**Example packets:**

```
S4|C2|MED       sector 4, 2 casualties, need medical
S7|CLR|0        sector 7 clear, no casualties
S2|FIRE|H       sector 2, fire, high severity
CMD|S4|GO       command: proceed to sector 4
REQ|SITREP      request situation report
ACK|S4          acknowledged sector 4
```

---

## Code tables

```ts
// lib/protocol.ts

export const SECTORS = ["S1","S2","S3","S4","S5","S6","S7","S8"] as const;

export const STATUS = {
  CLR:  "clear, no further action needed",
  MED:  "medical assistance required",
  FIRE: "active fire",
  TRAP: "persons trapped",
  EVAC: "evacuation in progress",
  BLK:  "route blocked / impassable",
  HAZ:  "hazardous material present",
} as const;

export const SEVERITY = { L: "low", M: "medium", H: "high" } as const;

export const VERBS = {
  CMD:    "command directive",
  REQ:    "request",
  ACK:    "acknowledgement",
  SITREP: "situation report",
  GO:     "proceed",
  HOLD:   "hold position",
} as const;
```

Unknown codes must **degrade, not error**. The agent guesses from
context. A garbled packet is normal in this medium — treat it as signal
loss, not a crash.

---

## Types

```ts
export type Packet = {
  raw: string;              // exactly what crossed the air
  fields: string[];         // split on |
  receivedAt: number;       // Date.now()
  confidence: "clean" | "partial";
};

export type SituationEntry = {
  sector: string;
  status: string;           // expanded, human-readable
  severity: "low" | "medium" | "high" | null;
  casualties: number | null;
  source: "local" | "acoustic";
  at: number;
};

export type AgentState = {
  role: "field" | "command";
  callsign: string;         // e.g. "UNIT-2"
  situation: SituationEntry[];
  log: LogEntry[];
};

export type LogEntry = {
  dir: "tx" | "rx";
  raw: string;              // the packet
  meaning: string;          // agent's expansion, plain language
  at: number;
};
```

---

## Agent interface

Lane B implements two functions. Lane A and C call them; nobody needs to
know how they work inside.

```ts
// situation → packet. Must return ≤24 chars matching the grammar.
compress(state: AgentState, intent: string): Promise<string>

// packet → meaning + updated state + optional reply
expand(state: AgentState, packet: Packet): Promise<{
  meaning: string;              // one plain-language line
  situation: SituationEntry[];  // merged state
  reply: string | null;         // packet to transmit back, or null
}>
```

**Both must have a non-AI fallback.** If the Anthropic API is
unreachable, expand via the code tables above with simple string
lookup. The demo cannot depend on network — that's the entire premise.

---

## Acoustic interface

Lane A implements. Lane C calls.

```ts
init(): Promise<void>
transmit(text: string): Promise<void>   // mutes mic while playing
listen(onPacket: (p: Packet) => void): Promise<void>
stop(): void
getLevel(): number                      // 0-1, for the visualizer
```

`getLevel()` exists so Lane C can render a live mic meter. On stage, a
moving meter is what proves to a judge that something real is happening
in an invisible medium. Don't skip it.

---

## Contract discipline

Frozen once agreed. To change: say it out loud to both other people,
edit `protocol.ts`, push immediately. Silent drift is how three-person
teams lose an hour.
