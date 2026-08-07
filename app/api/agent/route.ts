// app/api/agent/route.ts
// Thin. All the reasoning lives in lib/reason.ts.
//
// Never throws at the client — a failure here just means the device uses its
// code tables instead, which is the base path anyway.

import { NextResponse } from "next/server";
import { reasonCompress, reasonExpand } from "@/lib/reason";
import type { SituationEntry } from "@/lib/protocol";

export const runtime = "nodejs";
export const maxDuration = 15;

type Body = {
  mode?: "compress" | "expand";
  role?: string;
  callsign?: string;
  situation?: SituationEntry[];
  intent?: string;
  packet?: string;
};

export async function POST(req: Request) {
  let body: Body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "bad json" }, { status: 400 });
  }

  const role = body.role === "command" ? "command" : "field";
  const callsign = (body.callsign ?? "UNIT").slice(0, 12);
  const situation = Array.isArray(body.situation) ? body.situation.slice(0, 12) : [];

  try {
    if (body.mode === "compress") {
      const packet = await reasonCompress(role, callsign, situation, body.intent ?? "");
      return NextResponse.json(packet ? { packet } : { error: "no packet" });
    }

    if (body.mode === "expand") {
      const out = await reasonExpand(role, callsign, situation, body.packet ?? "");
      return NextResponse.json(out ?? { error: "no expansion" });
    }

    return NextResponse.json({ error: "unknown mode" }, { status: 400 });
  } catch (err) {
    console.error("[agent]", err);
    // Distinguish "no key configured" from "key rejected". They look identical
    // from the client otherwise, and staring at CODE TABLE with no idea which
    // one you're looking at wastes more time than the fallback ever saves.
    const status = (err as { status?: number })?.status;
    if (status === 401) return NextResponse.json({ error: "key_rejected" });
    if (status === 429) return NextResponse.json({ error: "rate_limited" });
    return NextResponse.json({ error: "agent unavailable" });
  }
}
