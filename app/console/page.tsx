"use client";

// app/page.tsx
// Both devices run this same page at the same URL. Nothing coordinates them
// but sound.

import { useCallback, useEffect, useRef, useState } from "react";
import * as acoustic from "@/lib/acoustic";
import { agentStatus, compress, describeOutgoing, expand } from "@/lib/agent";
import {
  makePacket,
  mergeSituation,
  parsePacket,
  setHops,
  toSituationEntry,
  withoutHops,
  type AgentState,
  type Packet,
  type SituationEntry,
} from "@/lib/protocol";
import * as codebook from "@/lib/codebook";
import { callsignFor, randomDemoPacket } from "@/lib/stubs";
import Composer from "@/components/Composer";
import OrdersPanel from "@/components/OrdersPanel";
import SectorGrid from "@/components/SectorGrid";
import SituationBoard from "@/components/SituationBoard";
import TransmitLog, { packetBytes, type UiLogEntry } from "@/components/TransmitLog";
import Waveform from "@/components/Waveform";

type Role = AgentState["role"];

// Don't answer the same packet twice, and never machine-gun the channel.
const REPLY_COOLDOWN_MS = 6000;
const REPLY_DELAY_MS = 900;

// Link layer. Anything referencing the same sector counts as an
// acknowledgement — the ACK rides on the reply the far side was already going
// to send, so reliability costs no extra airtime. Worst case round trip is
// ~1.5s out + up to 3.5s of agent + 0.9s pause + 1.5s back, so the window has
// to clear 8s or we'd resend over a reply that was already on its way.
const ACK_WINDOW_MS = 8000;
const MAX_ATTEMPTS = 2; // original plus one retransmit

// Mesh. A relay is only worth the airtime if it can't loop, so every packet
// this device sends, relays or hears is remembered by its hop-stripped body
// for 30s. Anything already in that set is an echo: acknowledge it, show it,
// but never expand it twice, never answer it, never rebroadcast it.
const SEEN_TTL_MS = 30_000;
const RELAY_MIN_MS = 1200;
const RELAY_JITTER_MS = 1400;
const DEFAULT_HOPS = 1;

const AGENT_LABEL: Record<string, string> = {
  agent: "AGENT LIVE",
  offline: "AGENT OFFLINE · TABLES",
  no_key: "NO API KEY · TABLES",
  key_rejected: "API KEY REJECTED · TABLES",
  rate_limited: "AGENT RATE LIMITED · TABLES",
};

let logSeq = 0;
const nextId = () => `e${++logSeq}`;

export default function Page() {
  const [role, setRole] = useState<Role | null>(null);
  const [started, setStarted] = useState(false);
  const [listening, setListening] = useState(false);
  const [booting, setBooting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [situation, setSituation] = useState<SituationEntry[]>([]);
  const [log, setLog] = useState<UiLogEntry[]>([]);
  const [intent, setIntent] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [transmitting, setTransmitting] = useState(false);
  const [pulseAt, setPulseAt] = useState(0);
  const [autoReply, setAutoReply] = useState(true);
  const [online, setOnline] = useState(true);
  const [lastSent, setLastSent] = useState<string | null>(null);
  const [band, setBand] = useState<acoustic.Band>("AUDIBLE");
  const [mesh, setMesh] = useState(false);
  const [codebookSize, setCodebookSize] = useState(0);
  const [flashSector, setFlashSector] = useState<string | null>(null);
  // Diagnostics stay one query param away for rehearsal, off screen for judges.
  // Read lazily rather than in an effect — it never changes after mount, and
  // the initialiser doesn't run during SSR.
  const [devTools] = useState(
    () => typeof window !== "undefined" && new URLSearchParams(window.location.search).has("dev")
  );
  const [tasked, setTasked] = useState<Record<string, string>>({});
  const [agentState, setAgentState] = useState<ReturnType<typeof agentStatus>>("no_key");
  const meshRef = useRef(false);
  const seenRef = useRef(new Map<string, number>());

  useEffect(() => {
    meshRef.current = mesh;
  }, [mesh]);

  // The mic callback lives outside React's render cycle — read state through
  // refs so it never sees a stale snapshot.
  const roleRef = useRef<Role>("field");
  const situationRef = useRef<SituationEntry[]>([]);
  const autoReplyRef = useRef(true);
  const lastReplyRef = useRef({ raw: "", at: 0 });

  useEffect(() => {
    situationRef.current = situation;
  }, [situation]);

  useEffect(() => {
    autoReplyRef.current = autoReply;
  }, [autoReply]);

  useEffect(() => {
    const sync = () => setOnline(navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  useEffect(() => () => acoustic.stop(), []);

  const currentState = useCallback((): AgentState => {
    const r = roleRef.current;
    return { role: r, callsign: callsignFor(r), situation: situationRef.current, log: [] };
  }, []);

  const pushLog = useCallback((entry: UiLogEntry) => {
    setLog((prev) => [entry, ...prev].slice(0, 40));
  }, []);

  /** Verb packets carry no status but still say something about a sector. */
  const noteDirective = useCallback((raw: string) => {
    const p = parsePacket(makePacket(raw));
    if (!p.sector || p.status) return;
    const label = p.verbs.includes("ACK")
      ? "ACKNOWLEDGED"
      : p.verbs.includes("HOLD")
        ? "HOLDING"
        : p.verbs.includes("GO")
          ? "TASKED"
          : null;
    if (label) setTasked((t) => ({ ...t, [p.sector as string]: label }));
  }, []);

  const patchLog = useCallback((id: string, patch: Partial<UiLogEntry>) => {
    setLog((prev) => prev.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  }, []);

  // id -> what we're still waiting to hear back about
  const pendingRef = useRef(
    new Map<
      string,
      { raw: string; sector: string; attempts: number; timer: ReturnType<typeof setTimeout> }
    >()
  );

  useEffect(() => {
    const pending = pendingRef.current;
    return () => pending.forEach((p) => clearTimeout(p.timer));
  }, []);

  // armAck retransmits, and send() arms it — a cycle. The ref breaks it.
  const armAckRef = useRef<
    (id: string, raw: string, sector: string, attempts: number, delay?: number) => void
  >(() => {});

  const armAck = useCallback(
    (id: string, raw: string, sector: string, attempts: number, delay = ACK_WINDOW_MS) => {
      // Jitter, so two devices that both time out don't retransmit in unison
      // and collide forever.
      const timer = setTimeout(async () => {
        const p = pendingRef.current.get(id);
        if (!p) return;

        if (p.attempts >= MAX_ATTEMPTS) {
          pendingRef.current.delete(id);
          patchLog(id, { ack: "failed" });
          return;
        }
        if (acoustic.isBusy()) {
          armAckRef.current(id, raw, sector, p.attempts, 1500); // wait out the channel
          return;
        }

        const next = p.attempts + 1;
        patchLog(id, { ack: "pending", tries: next });
        setTransmitting(true);
        try {
          await acoustic.transmit(raw);
        } catch {
          // a failed retransmit is just signal loss; the timer below decides
        } finally {
          setTransmitting(false);
        }
        armAckRef.current(id, raw, sector, next);
      }, delay + Math.random() * 1000);

      pendingRef.current.set(id, { raw, sector, attempts, timer });
    },
    [patchLog]
  );

  useEffect(() => {
    armAckRef.current = armAck;
  }, [armAck]);

  /** Anything mentioning the sector we're waiting on counts as an ACK. */
  const resolveAcks = useCallback(
    (packet: Packet) => {
      const inbound = parsePacket(packet);
      if (!inbound.sector) return;
      for (const [id, p] of pendingRef.current) {
        if (p.sector !== inbound.sector) continue;
        clearTimeout(p.timer);
        pendingRef.current.delete(id);
        // The ACK is the proof the far side holds this body. Only now is it
        // safe to refer to it by code — that is the whole safety argument for
        // the codebook, and it costs no extra round trip.
        const learned = codebook.learn(withoutHops(p.raw));
        patchLog(id, { ack: "acked", codebook: learned ? "learned" : undefined });
        if (learned) setCodebookSize(codebook.size());
      }
    },
    [patchLog]
  );

  /** Put a packet on the air and log it. */
  const send = useCallback(
    async (
      raw: string,
      meaning: string,
      source: "agent" | "tables",
      intentBytes?: number
    ) => {
      setTransmitting(true);
      const id = nextId();

      // If the far side has provably learned this body, refer to it by code
      // instead of spending airtime saying it again.
      const shorthand = codebook.knows(raw);
      const body = shorthand ? codebook.aliasFor(raw) : raw;

      // In mesh mode every originated packet carries one hop of TTL, so a
      // neighbour can carry it past the sender's earshot.
      const onAir = meshRef.current ? setHops(body, DEFAULT_HOPS) : body;
      try {
        await acoustic.transmit(onAir);
        setLastSent(onAir);
        // Remember both forms — an echo can come back as either.
        seenRef.current.set(withoutHops(onAir), Date.now());
        seenRef.current.set(raw, Date.now());

        // Semantics always come from the full body, never the alias: an
        // aliased report still needs its sector acknowledged.
        const parsed = parsePacket(makePacket(raw));
        const wantsAck = !parsed.verbs.includes("ACK") && !!parsed.sector;

        pushLog({
          id,
          dir: "tx",
          raw: onAir,
          meaning,
          at: Date.now(),
          source,
          intentBytes,
          airtimeMs: acoustic.lastAirtime(),
          ack: wantsAck ? "pending" : undefined,
          tries: wantsAck ? 1 : undefined,
          codebook: shorthand ? "hit" : undefined,
          wasBytes: shorthand ? packetBytes(raw) : undefined,
        });

        // Retransmits must repeat the body, not the alias — if the alias were
        // the thing that got lost, resending it changes nothing.
        noteDirective(onAir);
        if (wantsAck && parsed.sector) armAckRef.current(id, raw, parsed.sector, 1);
        setSituation((prev) =>
          mergeSituation(prev, toSituationEntry(makePacket(raw), "local"))
        );
      } catch (e) {
        setError(e instanceof Error ? e.message : "transmit failed");
      } finally {
        setTransmitting(false);
      }
    },
    [noteDirective, pushLog]
  );

  /** A packet landed. Expand it, merge it, maybe answer. */
  const handlePacket = useCallback(
    async (raw: Packet) => {
      setPulseAt(Date.now());

      // An alias only means something if this device learned the body. If it
      // did, everything downstream works on the expanded packet; if it didn't,
      // the packet degrades like any other unrecognised code.
      const aliasBody = codebook.isAlias(withoutHops(raw.raw))
        ? codebook.resolve(withoutHops(raw.raw))
        : null;
      const packet = aliasBody ? makePacket(aliasBody, raw.receivedAt) : raw;

      resolveAcks(packet);

      const now = Date.now();
      const base = withoutHops(packet.raw);
      const seen = seenRef.current;
      for (const [k, t] of seen) if (now - t > SEEN_TTL_MS) seen.delete(k);

      // Already know this one — our own packet coming back off a relay, or a
      // neighbour's rebroadcast. Proof the mesh moved it, but not new news.
      if (seen.has(base)) {
        seen.set(base, now);
        pushLog({
          id: nextId(),
          dir: "rx",
          raw: packet.raw,
          meaning: "Relay echo — this packet is already on the board.",
          at: packet.receivedAt,
          source: "tables",
          relay: true,
        });
        return;
      }
      seen.set(base, now);

      setBusy("expanding");
      const result = await expand(currentState(), packet);
      setAgentState(agentStatus());

      // Heard the body in full — now this device can recognise its code too.
      if (!aliasBody && codebook.learn(base)) setCodebookSize(codebook.size());

      pushLog({
        id: nextId(),
        dir: "rx",
        raw: aliasBody ? withoutHops(raw.raw) : packet.raw,
        meaning: aliasBody ? `${result.meaning} (expanded from codebook)` : result.meaning,
        at: packet.receivedAt,
        source: result.source,
        confidence: packet.confidence,
        codebook: aliasBody ? "hit" : undefined,
        wasBytes: aliasBody ? packetBytes(aliasBody) : undefined,
      });
      setSituation(result.situation);
      situationRef.current = result.situation;
      setBusy(null);

      noteDirective(packet.raw);
      const litUp = parsePacket(packet).sector;
      if (litUp) {
        setFlashSector(litUp);
        setTimeout(() => setFlashSector((s) => (s === litUp ? null : s)), 2500);
      }

      // Carry it one hop further. The transmit queue keeps this from
      // colliding with the auto-reply below.
      const hops = parsePacket(raw).hops;
      if (meshRef.current && hops && hops > 0) {
        const forwarded = setHops(base, hops - 1);
        seenRef.current.set(base, Date.now());
        setTimeout(
          () => {
            setTransmitting(true);
            void acoustic
              .transmit(forwarded)
              .then(() =>
                pushLog({
                  id: nextId(),
                  dir: "tx",
                  raw: forwarded,
                  meaning: `Relayed onward — ${describeOutgoing(forwarded)}`,
                  at: Date.now(),
                  source: "tables",
                  relay: true,
                  airtimeMs: acoustic.lastAirtime(),
                })
              )
              .catch(() => {})
              .finally(() => setTransmitting(false));
          },
          RELAY_MIN_MS + Math.random() * RELAY_JITTER_MS
        );
      }

      if (!autoReplyRef.current || !result.reply) return;

      const replyAt = Date.now();
      const { raw: lastRaw, at: lastAt } = lastReplyRef.current;
      if (result.reply === lastRaw && replyAt - lastAt < REPLY_COOLDOWN_MS) return;
      lastReplyRef.current = { raw: result.reply, at: replyAt };

      await new Promise((r) => setTimeout(r, REPLY_DELAY_MS));
      await send(result.reply, describeOutgoing(result.reply), result.source);
    },
    [currentState, noteDirective, pushLog, resolveAcks, send]
  );

  /** Role select doubles as the user gesture that unlocks audio. */
  const start = useCallback(
    async (chosen: Role) => {
      setBooting(true);
      setError(null);
      try {
        setRole(chosen);
        roleRef.current = chosen;
        await acoustic.init();

        // A denied mic must not block the whole device — it can still
        // transmit, and half a link beats a start screen on stage.
        try {
          await acoustic.listen((p) => void handlePacket(p));
          setListening(true);
        } catch (micErr) {
          setError(
            `Microphone unavailable (${
              micErr instanceof Error ? micErr.message : "denied"
            }) — transmit still works. The mic needs HTTPS and permission.`
          );
        }

        setStarted(true);
      } catch (e) {
        setRole(null);
        setError(
          e instanceof Error ? e.message : "could not start audio"
        );
      } finally {
        setBooting(false);
      }
    },
    [handlePacket]
  );

  const compose = useCallback(
    async (text: string) => {
      if (!text.trim() || transmitting) return;
      setBusy("compressing");
      setError(null);
      const { packet, source } = await compress(currentState(), text);
      setAgentState(agentStatus());
      setBusy(null);

      if (!packet) {
        // Better a visible failure than a confident wrong packet on the air.
        setError(
          `Couldn't compress "${text}" — nothing transmitted. Try one of the presets below, or name a sector plus what's happening: "sector 6, people trapped, urgent".`
        );
        return;
      }

      setIntent("");
      await send(
        packet,
        describeOutgoing(packet),
        source,
        new TextEncoder().encode(text).length
      );
    },
    [currentState, send, transmitting]
  );

  // ------------------------------------------------------------ start screen

  if (!started) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-8 p-6">
        <div>
          <h1 className="text-5xl font-bold tracking-[0.3em] text-signal">VYSE</h1>
          <p className="mt-3 text-sm leading-relaxed text-dim">
            Coordination that survives the loss of all networks. Two devices,
            one speaker, one microphone. No wifi. No Bluetooth. No pairing.
          </p>
        </div>

        <div className="space-y-3">
          <p className="text-[11px] tracking-widest text-dim">SELECT ROLE</p>
          {(["field", "command"] as const).map((r) => (
            <button
              key={r}
              disabled={booting}
              onClick={() => void start(r)}
              className="w-full rounded-md bg-panel p-4 text-left transition-colors hover:bg-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal disabled:opacity-50"
            >
              <div className="text-lg font-bold text-fg">
                {r === "field" ? "FIELD UNIT" : "COMMAND"}
              </div>
              <div className="text-xs text-dim">
                {r === "field"
                  ? "Reports what it sees. Callsign UNIT-2."
                  : "Tasks the field units. Callsign CMD-1."}
              </div>
            </button>
          ))}
        </div>

        <p className="text-xs leading-relaxed text-dim">
          {booting
            ? "Starting audio…"
            : "Tapping a role starts the microphone and the acoustic link."}
        </p>

        {error && (
          <p className="rounded-r-md border-l-2 border-alert bg-alert/10 py-3 pr-3 pl-4 text-xs text-alert">
            {error}
          </p>
        )}
      </main>
    );
  }

  // ------------------------------------------------------------------ main

  const activeRole: Role = role ?? "field";

  // Total traffic that has crossed the room. A judge can read this off the
  // screen without understanding anything else on it.
  const bytesCrossed = log.reduce((n, e) => n + packetBytes(e.raw), 0);
  const airtimeS = log.reduce((n, e) => n + (e.airtimeMs ?? 0), 0) / 1000;

  return (
    <main className="mx-auto flex min-h-dvh max-w-5xl flex-col gap-4 p-4 sm:p-6">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold tracking-[0.3em] text-signal">VYSE</h1>
        <span className="rounded-sm bg-raised px-2 py-1 text-[11px] tracking-widest text-dim">
          {callsignFor(activeRole)} · {activeRole.toUpperCase()}
        </span>
        <span
          className={`ml-auto rounded px-2 py-1 text-[11px] font-bold tracking-widest ${
            online
              ? "border border-edge text-dim"
              : "border border-live/50 bg-live/10 text-live"
          }`}
        >
          {online
            ? "NETWORK UP · ACOUSTIC LINK ACTIVE"
            : "NO NETWORK · ACOUSTIC LINK ACTIVE"}
        </span>
      </header>

      <Waveform
        getSpectrum={acoustic.getSpectrum}
        getLevel={acoustic.getLevel}
        pulseAt={pulseAt}
        transmitting={transmitting}
        active={listening}
      />

      {/* A field unit waits to be told what to do and needs to answer; a
          command unit reads the board and tasks against it. Same data, two
          jobs, so the page leads with a different thing for each. */}
      {activeRole === "field" && (
        <OrdersPanel
          log={log}
          disabled={transmitting}
          onAcknowledge={(packet) => {
            setError(null);
            void send(packet, describeOutgoing(packet), "tables");
          }}
        />
      )}

      {activeRole === "command" && (
        <section className="space-y-3">
          <h2 className="text-[11px] tracking-[0.2em] text-dim">
            SECTOR BOARD · {situation.length}/8 KNOWN
          </h2>
          <SectorGrid situation={situation} flashSector={flashSector} tasked={tasked} />
        </section>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {/* ------------------------------------------------------- compose */}
        <section className="space-y-3">
          <h2 className="text-[11px] tracking-[0.2em] text-dim">
            {activeRole === "command" ? "TASK A UNIT" : "REPORT WHAT YOU SEE"}
          </h2>

          {/* Deterministic path: composing a packet can't fail. The freeform
              box below needs the agent, and the agent needs a network this
              product is premised on not having. */}
          <Composer
            role={activeRole}
            disabled={transmitting}
            onTransmit={(packet, meaning) => {
              setError(null);
              void send(packet, meaning, "tables");
            }}
          />

          <details className="group">
            <summary className="cursor-pointer list-none text-[10px] tracking-[0.2em] text-dim transition-colors hover:text-fg/70">
              <span className="inline-block transition-transform group-open:rotate-90">
                ▸
              </span>{" "}
              OR DESCRIBE IT IN WORDS
              <span className={agentState === "agent" ? "text-live" : "text-dim/60"}>
                {" "}
                · {agentState === "agent" ? "AGENT" : "NEEDS AGENT"}
              </span>
            </summary>

            <div className="mt-2 flex gap-2">
              <input
                value={intent}
                onChange={(e) => setIntent(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void compose(intent);
                }}
                placeholder="Sector 4 cleared, two casualties, need medical…"
                aria-label="Describe the situation in plain language"
                className="min-h-12 min-w-0 flex-1 rounded-md bg-raised px-3 text-sm outline-none transition-colors placeholder:text-dim/70 focus-visible:ring-2 focus-visible:ring-signal/50"
              />
              <button
                onClick={() => void compose(intent)}
                disabled={transmitting || !intent.trim()}
                className="min-h-12 rounded-md bg-raised px-4 text-sm font-bold tracking-[0.2em] text-fg/80 transition-colors hover:text-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal disabled:opacity-40"
              >
                SEND
              </button>
            </div>
          </details>

          {/* A failure nobody notices is the same as a wrong packet. */}
          {error && (
            <p
              role="alert"
              className="rounded-r-md border-l-2 border-alert bg-alert/10 py-3 pr-3 pl-4 text-sm leading-snug text-alert"
            >
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3 text-xs text-dim">
            <button
              onClick={() => setAutoReply((v) => !v)}
              className="min-h-11 rounded-md bg-raised px-3 tracking-widest transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
            >
              AUTO-REPLY{" "}
              <span className={autoReply ? "text-live" : "text-dim"}>
                {autoReply ? "ON" : "OFF"}
              </span>
            </button>
            <button
              onClick={() =>
                lastSent && void send(lastSent, describeOutgoing(lastSent), "tables")
              }
              disabled={!lastSent || transmitting}
              className="min-h-11 rounded-md bg-raised px-3 tracking-widest transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal disabled:opacity-40"
            >
              RESEND LAST
            </button>
            {busy && <span className="text-signal">{busy}…</span>}
          </div>

          <h2 className="pt-2 text-[11px] tracking-widest text-dim">
            SITUATION · {situation.length}/8 SECTORS KNOWN
          </h2>
          <SectorGrid situation={situation} flashSector={flashSector} tasked={tasked} />
          <details className="text-xs text-dim">
            <summary className="cursor-pointer tracking-widest">DETAIL</summary>
            <div className="pt-2">
              <SituationBoard situation={situation} />
            </div>
          </details>
        </section>

        {/* ----------------------------------------------------------- log */}
        <section className="space-y-3">
          <h2 className="text-[11px] tracking-widest text-dim">TRAFFIC</h2>
          <TransmitLog entries={log} />
        </section>
      </div>

      <footer className="mt-auto flex flex-wrap items-center gap-3 pt-4 text-[11px] text-dim">
        <span>
          {log.length} PACKETS · {bytesCrossed} BYTES · {airtimeS.toFixed(1)}s AIRTIME
        </span>
        {codebookSize > 0 && (
          <span className="text-live">⌘ CODEBOOK {codebookSize}</span>
        )}
        <span
          className={
            agentState === "agent"
              ? "text-live"
              : agentState === "key_rejected" || agentState === "rate_limited"
                ? "text-alert"
                : "text-dim"
          }
          title="Why the code tables are being used instead of the agent"
        >
          {AGENT_LABEL[agentState]}
        </span>
        <span className="text-edge">|</span>
        <span>{acoustic.protocolName()}</span>
        {/* Both devices must be on the same band or nothing decodes. */}
        <button
          onClick={() => {
            const next = band === "ULTRASOUND" ? "AUDIBLE" : "ULTRASOUND";
            acoustic.setBand(next);
            setBand(next);
            setError(
              `Band is now ${next}. The other device must switch too — a mismatch decodes nothing.`
            );
          }}
          disabled={transmitting}
          className={`min-h-11 rounded-md px-3 tracking-widest transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal disabled:opacity-40 ${
            band === "ULTRASOUND" ? "bg-live/15 text-live" : "bg-raised hover:text-fg"
          }`}
        >
          {band === "ULTRASOUND" ? "◊ INAUDIBLE" : "◊ GO INAUDIBLE"}
        </button>
        <button
          onClick={() => setMesh((v) => !v)}
          className={`min-h-11 rounded-md px-3 tracking-widest transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal ${
            mesh ? "bg-signal/15 text-signal" : "bg-raised hover:text-fg"
          }`}
        >
          ⇄ MESH {mesh ? "ON" : "OFF"}
        </button>
        {devTools && (
          <button
            onClick={() => void handlePacket(randomDemoPacket())}
            className="ml-auto min-h-11 rounded-md bg-raised px-3 tracking-widest transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
          >
            SIMULATE RX
          </button>
        )}
        <button
          onClick={() => {
            // Plays a packet without gating the mic — this device should hear
            // itself. Isolates "my code is broken" from "the room is loud".
            setError(null);
            setTransmitting(true);
            void acoustic
              .selfTest()
              .catch((e) => setError(e instanceof Error ? e.message : "self-test failed"))
              .finally(() => setTransmitting(false));
          }}
          disabled={!listening || transmitting}
          className={`min-h-11 rounded-md bg-raised px-3 tracking-widest transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal disabled:opacity-40 ${devTools ? "" : "ml-auto"}`}
        >
          SELF-TEST
        </button>
      </footer>
    </main>
  );
}
