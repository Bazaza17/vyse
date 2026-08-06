# VYSE

**Coordination that survives the loss of all networks.**

When cell towers and wifi go down — hurricane, earthquake, wildfire — responders
lose the ability to coordinate. VYSE lets two devices talk to each other over
**sound**. No wifi, no Bluetooth, no pairing, no infrastructure. A speaker, a
microphone, and an AI agent on each device.

## The idea

Acoustic bandwidth is tiny — ggwave's audible-fast protocol moves roughly 8–16
bytes per second. A JSON blob is impossible. A sentence is impossible.

So we don't transmit meaning. We transmit a **code**, and the receiving agent
expands it.

```
Agent A reasons  →  "sector 4 cleared, 2 casualties, need medical"
                 ↓  compress
Over the air     →  "S4|C2|MED"        9 bytes, ~1.5 seconds of tone
                 ↓  expand
Agent B receives →  full situational understanding + a decision
```

The agent is the decompression layer. That is the technical idea, and it is what
makes the AI load-bearing rather than decorative.

## Run it

```bash
npm install
npm run dev
```

Open `http://localhost:3000` on two machines (localhost or HTTPS only — the
microphone requires a secure context). Pick a role on each, then transmit.

Optional, for the AI path:

```bash
echo "ANTHROPIC_API_KEY=sk-ant-..." > .env.local
```

Without a key the app still works end to end — it falls back to the code tables
in `lib/protocol.ts`. That is deliberate: **the demo cannot depend on network,
because no-network is the entire premise.** The Anthropic call is an enhancement
with a 3.5-second leash; airplane mode skips it without even trying.

## Layout

```
/app
  page.tsx              the whole interface
  /api/agent/route.ts   thin route; reasoning lives in /lib
/components
  Waveform.tsx          mic meter + packet-landing pulse
  TransmitLog.tsx       raw packet next to its expansion
  SituationBoard.tsx    what this device believes
/lib
  acoustic.ts           ggwave encode / decode / listen
  agent.ts              compress / expand, with the non-AI fallback
  reason.ts             server-only Anthropic calls
  protocol.ts           SHARED CONTRACT — packet codes and types
  stubs.ts              presets and fixtures
/public
  ggwave.js             vendored from node_modules (see below)
```

## Packet format

Uppercase alphanumerics and `|`, two to four fields, hard ceiling 24 characters.

```
S4|C2|MED     sector 4, 2 casualties, medical needed
S7|CLR|0      sector 7 clear, no casualties
S2|FIRE|H     sector 2, fire, high severity
CMD|S4|GO     command: proceed to sector 4
REQ|SITREP    request a situation report
ACK|S4        acknowledged, sector 4
```

Unknown codes degrade rather than error. A garbled packet is normal in this
medium — it is signal loss, not a crash.

## Tuning for a loud room

Everything that matters is at the top of [`lib/acoustic.ts`](lib/acoustic.ts).

Measured on one machine with a 9-byte packet against synthetic noise, 6 trials
each:

| protocol          | airtime | clean | +5% | +15% | +30% |
| ----------------- | ------- | ----- | --- | ---- | ---- |
| `AUDIBLE_NORMAL`  | 1.83s   | 6/6   | 6/6 | 6/6  | 0/6  |
| `AUDIBLE_FAST`    | 1.45s   | 6/6   | 6/6 | 4/6  | 0/6  |
| `AUDIBLE_FASTEST` | 1.07s   | 6/6   | 6/6 | 4/6  | 0/6  |
| `ULTRASOUND_FAST` | 1.45s   | 6/6   | 6/6 | 5/6  | 0/6  |

**If the room is loud, switch `PROTOCOL_KEY` to `AUDIBLE_NORMAL`.** It costs
0.4s of airtime and is the single most effective knob available. Both devices
must run the same protocol — it is hardcoded for exactly that reason.

`VOLUME` (1–100) is the other lever. Higher carries further and distorts more.

## Constraints worth knowing

- **Microphone requires HTTPS.** Vercel or localhost.
- **AudioContext stays suspended until a user gesture.** Choosing a role is that
  gesture.
- **`echoCancellation`, `noiseSuppression`, and `autoGainControl` must stay
  off.** Browser audio processing destroys the tones.
- **A device can hear itself.** The mic is gated while transmitting, with a
  300ms settling delay afterwards.
- **Auto-reply never answers an `ACK`**, and won't repeat the same reply inside
  6 seconds. Two devices that answer everything ping-pong forever.

## Why ggwave is vendored

ggwave's emscripten build calls `require("fs")`, which no browser bundler can
resolve. Rather than fight it, `public/ggwave.js` is a verbatim copy of
`node_modules/ggwave/ggwave.js`, loaded as a plain script at init. The WASM is
inlined in that file, so it is one request. Refresh it with:

```bash
npm run vendor:ggwave
```

## Stack

Next.js · TypeScript · Tailwind · ggwave (WASM) · Web Audio API · Anthropic API ·
Vercel. No database, no auth — state lives in memory on each device, which is
correct for the premise rather than a shortcut.
