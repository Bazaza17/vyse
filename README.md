# VYSE

**Coordination that survives the loss of all networks.**

When cell towers and wifi go down — hurricane, earthquake, wildfire — responders
lose the ability to coordinate. VYSE lets devices talk to each other over
**sound**. No wifi, no Bluetooth, no pairing, no infrastructure. A speaker, a
microphone, and an AI agent on each device.

**Live:** https://vyse-sand.vercel.app

---

## The idea

Acoustic bandwidth is tiny — roughly 8–16 bytes per second. A JSON blob is
impossible. A sentence is impossible.

So we don't transmit meaning. We transmit a **code**, and the receiving agent
expands it.

```
Agent A reasons  →  "north side cleared, 2 casualties, need medical"
                 ↓  compress
Over the air     →  "N|C2|MED"         8 bytes, ~1.5 seconds of tone
                 ↓  expand
Agent B receives →  full situational understanding + a decision
```

The agent is the decompression layer. The receiving device ends up holding a
world model nobody ever sent it — only an index into one. That is the technical
claim, and it is what makes the AI load-bearing rather than decorative.

---

## What's actually in here

Four layers sit on top of the acoustic link. They were built in this order
because each one is the precondition for the next.

### 1. The codec

Every transmission shows its own compression on screen:
`31 B intent → 9 B on air · 3:1 · 1.5s air`. The footer keeps running totals of
packets, bytes and airtime for the whole session.

### 2. The link layer — piggybacked ACKs

A packet naming a sector is held pending until something referencing that
sector comes back. The far side was already going to reply, so the
acknowledgement **rides on the reply** and costs no extra airtime — a bare ACK
would burn another 1.5s of tone.

No answer inside 8 seconds and it resends once, then marks the packet lost. The
window has to clear a worst-case round trip (1.5s out, up to 3.5s of agent
reasoning, 0.9s pause, 1.5s back) or we would resend over a reply that was
already in the air. Retransmits are jittered so two devices that time out
together don't collide in lockstep.

An ACK is never acknowledged. That's how you fill a room with tones forever.

### 3. The mesh — one hop of relay

Packets can carry an `H<n>` time-to-live. A device that hears one rebroadcasts
the body with the hop spent, so a third device out of earshot of the sender
still gets the report.

Loop control is the whole problem with a mesh: every packet a device sends,
relays or hears is remembered by its hop-stripped body for 30 seconds. A body
already in that set is an echo — acknowledged and displayed, but never expanded
twice, never answered, never rebroadcast.

### 4. The codebook — the agents shorten their own protocol

Once a body has been acknowledged, both devices refer to it by a two-character
code instead of spending airtime saying it again. `SW|FIRE|H` becomes `R|KC`.

The usual problem with negotiated compression is agreeing on the code without
spending more airtime than you save, and never disagreeing about what a code
means. Two properties make it safe:

- **The code is derived, not assigned.** FNV-1a over the body, base36. Both
  devices compute the same code from the same bytes with **zero negotiation
  packets**.
- **A code is only used after the body was ACKed.** The link layer's
  acknowledgement is the proof the far side holds the entry, so an alias can
  never reference something the receiver never learned.

Hash collisions are refused rather than resolved — a second body wanting an
occupied code keeps getting sent in full. Slower, never wrong. An unknown code
degrades like any other unrecognised packet.

**Measured honestly:** 9 bytes → 4 bytes is **2.3× fewer bytes**, but only
**~18% less airtime**, because ggwave quantises payloads into blocks. A 9-byte
and an 11-byte payload both cost 1.45s. Don't call it "3× faster."

| payload | bytes | airtime |
|---|---|---|
| `R\|KC` | 4 | 1.19s |
| `SW\|FIRE\|H` | 9 | 1.45s |
| `N\|C2\|MED\|H` | 10 | 1.45s |
| `N\|C2\|MED\|H1` | 12 | 1.58s |

---

## Run it

```bash
npm install
npm run dev
```

Open `http://localhost:3000` on two machines — localhost or HTTPS only, the
microphone requires a secure context. Pick a role on each, then transmit.

### The agent path (optional but recommended)

```bash
echo "ANTHROPIC_API_KEY=sk-ant-..." > .env.local
```

On Vercel: **Project → Settings → Environment Variables**, or
`vercel env add ANTHROPIC_API_KEY production` followed by a redeploy.

Without a key everything still works end to end — it falls back to the code
tables in `lib/protocol.ts`, and the traffic log says `CODE TABLE` instead of
`AGENT`. That is deliberate: **the demo cannot depend on network, because
no-network is the entire premise.** The Anthropic call is an enhancement with a
3.5-second leash, and airplane mode skips it without even trying.

The one thing the key noticeably improves is freeform input. Without it,
"describe the situation" is keyword matching; with it, the agent reads the
sentence.

---

## Packet format

Uppercase alphanumerics and `|`, two to four fields, hard ceiling 24 characters.

```
N|C2|MED      north sector, 2 casualties, medical needed
E|CLR|0       east sector clear, no casualties
SW|FIRE|H     southwest sector, fire, high severity
CMD|NE|GO     command: proceed to the northeast
REQ|SITREP    request a situation report
ACK|W         acknowledged, west sector
N|C2|MED|H1   the same report, carrying one relay hop
R|KC          a codebook alias for a body both sides have acknowledged
```

Locations are compass points, not numbered sectors. "Sector 4" is invented
jargon that needs a legend; everyone already knows where north is, and it costs
the same byte budget.

Unknown codes degrade rather than error. A garbled packet is normal in this
medium — it is signal loss, not a crash.

`H<n>` is the mesh hop count. It does not collide with `H` for high severity
(the hop field requires a digit) or with compass codes (none are `H`).

---

## Tuning for a loud room

Everything that matters is at the top of [`lib/acoustic.ts`](lib/acoustic.ts).

Measured with a 9-byte packet against synthetic noise, 6 trials each:

| protocol | airtime | clean | +5% | +15% | +30% |
| --- | --- | --- | --- | --- | --- |
| `AUDIBLE_NORMAL` | 1.83s | 6/6 | 6/6 | **6/6** | 0/6 |
| `AUDIBLE_FAST` | 1.45s | 6/6 | 6/6 | 4/6 | 0/6 |
| `AUDIBLE_FASTEST` | 1.07s | 6/6 | 6/6 | 4/6 | 0/6 |
| `ULTRASOUND_FAST` | 1.45s | 6/6 | 6/6 | 5/6 | 0/6 |

**If the room is loud, switch the default band to `ROBUST` (AUDIBLE_NORMAL).**
It costs 0.4s of airtime and is the single most effective knob available.

`VOLUME` (1–100) is the other lever — higher carries further and distorts more.

The band can also be switched at runtime from the footer, including to
ultrasound. **Both devices must be on the same band or nothing decodes.**

---

## Diagnosing a dead link

`SELF-TEST LOOPBACK` in the footer plays a packet **without muting the
microphone**, so the device should hear itself through its own speaker.

- A packet lands → the whole chain works, and any two-device failure is volume,
  distance, or room noise.
- Nothing lands → the fault is local: mic permission, a dead audio graph, or a
  band mismatch.

`SIMULATE RX` injects a packet without using audio at all, for testing the
agent and UI on one machine.

---

## Constraints worth knowing

- **Microphone requires HTTPS.** Vercel or localhost.
- **AudioContext stays suspended until a user gesture.** Choosing a role is
  that gesture.
- **`echoCancellation`, `noiseSuppression` and `autoGainControl` must stay
  off.** Browser audio processing destroys the tones.
- **A device can hear itself.** The mic is gated while transmitting, with a
  300ms settling delay and a watchdog so a stalled playback can never leave the
  gate shut.
- **One speaker, one channel.** Relays, auto-replies and retransmits all queue
  through a single transmitter; overlapping waveforms decode as nothing.
- **`ggwave.init()` returns `0` for the first instance on a page.** It is falsy.
  Every check against it must be `=== null`.
- **Hold the `MediaStreamAudioSourceNode` at module scope.** If nothing
  references it, Chrome garbage collects it and tears down the mic graph with
  no error — the meter goes flat and nothing ever decodes.

---

## Layout

```
/app
  page.tsx              the whole interface
  /api/agent/route.ts   thin route; reasoning lives in /lib
/components
  Waveform.tsx          mic meter, band activity, packet-landing pulse
  TransmitLog.tsx       raw packet next to its expansion
  SituationBoard.tsx    what this device believes
/lib
  acoustic.ts           ggwave encode/decode/listen, bands, transmit queue
  agent.ts              compress/expand, with the non-AI fallback
  codebook.ts           derived aliases for acknowledged bodies
  reason.ts             server-only Anthropic calls
  protocol.ts           SHARED CONTRACT — packet grammar, code tables, types
  stubs.ts              presets and fixtures
/public
  ggwave.js             vendored from node_modules (see below)
```

### Why ggwave is vendored

Its emscripten build calls `require("fs")`, which no browser bundler can
resolve. `public/ggwave.js` is a verbatim copy of `node_modules/ggwave/ggwave.js`
loaded as a plain script at init. The WASM is inlined, so it is one request.
Refresh with `npm run vendor:ggwave`.

---

## Stack

Next.js · TypeScript · Tailwind · ggwave (WASM) · Web Audio API · Anthropic API
(`claude-opus-5`) · Vercel.

No database, no auth. State lives in memory on each device — correct for the
premise rather than a shortcut.
