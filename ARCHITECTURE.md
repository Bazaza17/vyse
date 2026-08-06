# VYSE — Architecture

**Coordination that survives the loss of all networks.**

When cell towers and wifi go down — hurricane, earthquake, wildfire —
responders lose the ability to coordinate. VYSE lets devices talk to each
other over **sound**. No wifi, no Bluetooth, no pairing, no infrastructure.
A speaker, a microphone, and an AI agent on each device.

Each device runs an agent holding local situation state. Agents transmit
compressed status packets as audio tones. Receiving agents decode, reason
against what they already know, and respond. Information propagates
device to device with zero network.

---

## Prime directive: build for the demo

Judges see three minutes of live product. Nothing else.

**The moment:** put both devices in airplane mode, visibly, on stage.
Then they coordinate anyway.

Everything else is supporting cast. Anything not on that path gets
hardcoded, faked, or cut.

---

## The insight that shapes everything

**Acoustic bandwidth is tiny.** ggwave's audible-fast protocol moves
roughly 8–16 bytes per second. A JSON blob is impossible. A sentence is
impossible.

So we don't transmit meaning — we transmit a **code**, and the receiving
agent expands it.

```
   Agent A reasons  →  "sector 4 cleared, 2 casualties, need medical"
                    ↓  compress
   Over the air     →  "S4|C2|MED"          (9 bytes, ~1 second)
                    ↓  expand
   Agent B receives →  full situational understanding + a decision
```

The agent is the decompression layer. That is the actual technical idea
here, and it is what makes the AI load-bearing rather than decorative.
Say this out loud in the pitch.

---

## System shape

```
   ┌──────────────── DEVICE A ────────────────┐
   │  Agent (Claude)                          │
   │    holds local state, decides what to say│
   │        ↓ compress to packet              │
   │  Encoder → ggwave → speaker  ))))        │
   └──────────────────────────────────────────┘
                        ))))  audio, ~1-2s
   ┌──────────────── DEVICE B ────────────────┐
   │  microphone → ggwave → Decoder           │
   │        ↓ packet                          │
   │  Agent (Claude)                          │
   │    expands, merges into state, decides   │
   │        ↓                                 │
   │  transmits response  ))))                │
   └──────────────────────────────────────────┘
```

Both devices run **the same page** at the same public URL. No server
coordination between them — that would defeat the entire premise. The
only channel between devices is sound.

Note: the Anthropic API call still needs network. That's honest and fine
— the *coordination channel* is what's offline. Say it that way. Have a
canned local fallback so the agent still speaks if the API is unreachable.

---

## Lane split (3 builders)

### Lane A — The pipe
Owns: `lib/acoustic.ts`

The riskiest piece. Starts first, gets the most senior person.

- ggwave WASM init, encode, decode
- Web Audio: `AudioContext` playback, `getUserMedia` capture
- Protocol selection and noise tuning
- Send/receive proven in the actual venue, at venue volume

**Nothing else matters until this works.** If it can't decode reliably in
the room by 7:00, the whole project changes.

### Lane B — The agents
Owns: `lib/agent.ts`, `/app/api/agent/route.ts`

- Agent state model (what this device knows)
- Compress: situation → packet code
- Expand: packet code → meaning + decision
- Anthropic API calls, with a canned fallback for no-network

### Lane C — The interface
Owns: `app/page.tsx`, `/components`

- Role select (Field Unit / Command)
- Live transmission log — what was sent, what was heard, the raw packet
- Situation state view
- **Waveform / listening visualizer** — a mic level meter and a visible
  pulse when a packet lands. This is what makes an invisible medium
  legible on stage. It is not decoration; it is the demo.
- Airplane-mode banner: "NO NETWORK — ACOUSTIC LINK ACTIVE"

---

## Packet format

Deliberately brutal. Every byte costs ~100ms of airtime.

```
S4|C2|MED
│  │  └── payload code
│  └───── casualty count
└──────── sector id
```

Full spec in CONTRACTS.md. Rules:
- Uppercase alphanumeric and `|` only
- Target under 16 bytes, hard ceiling 24
- No JSON, no spaces, no punctuation beyond the delimiter
- Unknown codes degrade gracefully — the agent guesses rather than errors

---

## Stack

- Next.js + TypeScript + Tailwind
- **ggwave** (WASM) — acoustic modem
- Web Audio API — playback and capture
- Anthropic API — agent reasoning
- Vercel — HTTPS, which the microphone requires

No database. No auth. State lives in memory on each device — that's
correct for the premise, not a shortcut.

---

## Known risks

| Risk | Reality |
|---|---|
| **Room noise** | The real threat. Mic can't hear tones over 200 people. Test in the room, not a quiet corner. Try both audible and ultrasonic protocols. |
| Mic permission | Needs HTTPS. Vercel or localhost only. |
| Autoplay policy | AudioContext stays suspended until a user gesture. One "Start" button. |
| Protocol mismatch | Both ends must use the same `ProtocolId`. Hardcode it. |
| Latency | 1–2s per packet. Design for it — make it feel deliberate, not broken. |
| Feedback loop | A device can hear itself. Mute the mic while transmitting. |

---

## Repo layout

```
/app
  page.tsx              Lane C — the whole interface
  /api/agent/route.ts   Lane B — reasoning
/components
  TransmitLog.tsx       Lane C
  Waveform.tsx          Lane C — the visualizer
/lib
  acoustic.ts           Lane A — encode/decode/listen
  agent.ts              Lane B — compress/expand
  protocol.ts           shared — packet codes, all three import this
  stubs.ts              shared — fixtures
.cursorrules
README.md
PRD.md
```

`lib/protocol.ts` is the only shared file. Changes get announced out loud
and pushed immediately.
