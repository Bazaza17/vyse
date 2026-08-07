// lib/stubs.ts
// Fixtures. Preset buttons are the degradation path for freeform input
// (BUILD_PLAN step 3) — they are also just faster to hit on stage.

import { makePacket, type AgentState, type Packet } from "./protocol";

export const FIELD_PRESETS = [
  "Sector 4 cleared, 2 casualties, need medical",
  "Sector 2 on fire, high severity",
  "Persons trapped in sector 6, urgent",
  "Route to sector 3 blocked by debris",
  "Sector 7 clear, no casualties",
] as const;

export const COMMAND_PRESETS = [
  "Request situation report",
  "Proceed to sector 4",
  "Hold position at sector 2",
  "Acknowledge sector 6",
  "Dispatch a team to sector 6",
] as const;

export function presetsFor(role: AgentState["role"]): readonly string[] {
  return role === "command" ? COMMAND_PRESETS : FIELD_PRESETS;
}

export function callsignFor(role: AgentState["role"]): string {
  return role === "command" ? "CMD-1" : "UNIT-2";
}

export function initialState(role: AgentState["role"]): AgentState {
  return { role, callsign: callsignFor(role), situation: [], log: [] };
}

/** Lane C wired the UI against these before the pipe existed. Keep for testing. */
export const DEMO_PACKETS: Packet[] = [
  makePacket("S4|C2|MED"),
  makePacket("S2|FIRE|H"),
  makePacket("REQ|SITREP"),
  makePacket("CMD|S4|GO"),
  makePacket("S9|XX|ZZ"), // deliberately garbled — must degrade, not crash
  makePacket("S3|BLK|H1"), // carries a hop — exercises the mesh relay
];

export function randomDemoPacket(): Packet {
  const p = DEMO_PACKETS[Math.floor(Math.random() * DEMO_PACKETS.length)];
  return makePacket(p.raw);
}
