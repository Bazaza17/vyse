// lib/stubs.ts
// Fixtures. Preset buttons are the degradation path for freeform input
// (BUILD_PLAN step 3) — they are also just faster to hit on stage.

import { makePacket, type AgentState, type Packet } from "./protocol";

export function callsignFor(role: AgentState["role"]): string {
  return role === "command" ? "CMD-1" : "UNIT-2";
}

export function initialState(role: AgentState["role"]): AgentState {
  return { role, callsign: callsignFor(role), situation: [], log: [] };
}

/** Lane C wired the UI against these before the pipe existed. Keep for testing. */
export const DEMO_PACKETS: Packet[] = [
  makePacket("N|C2|MED"),
  makePacket("SW|FIRE|H"),
  makePacket("REQ|SITREP"),
  makePacket("CMD|N|GO"),
  makePacket("XX|YY|ZZ"), // deliberately garbled — must degrade, not crash
  makePacket("E|BLK|H1"), // carries a hop — exercises the mesh relay
];

export function randomDemoPacket(): Packet {
  const p = DEMO_PACKETS[Math.floor(Math.random() * DEMO_PACKETS.length)];
  return makePacket(p.raw);
}
