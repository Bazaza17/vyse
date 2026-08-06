# VYSE — Build Plan

3 builders. PRD locks 6:30. Hard cutoff 9:30. First submission ~8:00.

**We are building for one moment:** both devices in airplane mode,
visibly, still coordinating. Everything serves that.

---

## RIGHT NOW — the go/no-go (20 minutes, one person)

Before anything else, before the PRD, before any architecture:

- [ ] `npm i ggwave` in a throwaway Next.js page
- [ ] One button that transmits "TEST"
- [ ] One listener that logs what it hears
- [ ] **Run it in the actual room, at actual room volume**

If two tabs on two laptops can pass a string across the room right now,
the project is real. If they can't after 20 minutes of protocol and
volume tweaking, **stop and go back to a screen-based project.** You
cannot fix room acoustics with more code.

The other two people scaffold the repo while this runs.

---

## 6:30 — PRD LOCK

Promise exactly this:
- Two devices coordinate over sound with no network
- Agents compress meaning into packets and expand on receipt
- Live transmission log and listening visualizer
- Public URL, works on any two devices

Nothing else. You can cut after this, never add.

---

## 6:30 – 7:15 — Skeleton

**Lane A** — `lib/acoustic.ts` working end to end. Transmit and receive
across the room. This is still the only thing that matters.

**Lane B** — `lib/protocol.ts` code tables; `compress`/`expand` returning
**hardcoded lookups first**, Anthropic call second. The non-AI path is
the fallback, so build it as the base.

**Lane C** — page renders: role select, transmit button, log, mic level
meter. Wire it to fake packets first.

**Target:** open the deployed URL on two laptops, hit send on one, see it
land on the other.

---

## 7:15 – 8:00 — Agents on top

**Lane B** — real Anthropic calls. Agent decides what to transmit from
state. On receipt, expands and merges. Falls back to lookup on any error.

**Lane C** — the visualizer earns its keep: waveform moving, packet
landing with a visible pulse, raw code shown next to its expansion. The
"NO NETWORK — ACOUSTIC LINK ACTIVE" banner.

**Lane A** — noise hardening. Test at full room volume with people
talking. Tune protocol and volume. Add retransmit on failed decode.

**8:00 — SUBMIT.** Public repo, live URL, README, `.cursorrules`, PRD.
Whatever state. Earliest submission breaks ties. Keep going after.

---

## 8:00 – 8:45 — Depth

Multi-hop (A → B → C relay) if the pipe is solid. More packet types.
Better visualizer. Resubmit as it improves.

---

## 8:45 — FREEZE

- [ ] Two devices, fresh incognito, **both in airplane mode** — full
      round trip works
- [ ] Run it three times. Any flakiness gets cut.
- [ ] Bring your own speaker if the laptop is quiet
- [ ] README, `.cursorrules`, repo public, final resubmit

---

## Demo script (3 min)

1. **(20s)** "When the towers go down, responders lose each other.
   This happens every hurricane season, here."
2. **(15s)** Hold up two phones. Turn on airplane mode. Show the screens.
3. **(90s)** Type a situation on device A. It chirps. Device B's meter
   moves, the packet lands, the agent expands it into meaning and
   responds. Chirp back. Show the raw code next to the expansion.
4. **(20s)** "Nine bytes crossed the room. The agent turned it into a
   decision. No network touched this."
5. **(15s)** What's next: mesh relay, wider code vocabulary.

One person talks, one person drives.

---

## Degradation order

Cut in this order, decided now so nobody argues at 8:15:

1. Multi-hop relay → two devices only
2. Live Anthropic calls → code-table lookup (still expands, still works)
3. Freeform input → preset situation buttons
4. Fancy waveform → simple level bar
5. Bidirectional → one-way transmit with a manual reply

**Never cut:** transmit and receive working, the mic level meter, the
airplane-mode reveal.

---

## Risks

| Risk | Mitigation |
|---|---|
| **Room noise kills decode** | Test now. Try AUDIBLE_NORMAL (slower, more robust). External speaker. Hold devices close on stage. |
| Mic needs HTTPS | Vercel or localhost only |
| AudioContext suspended | Init from a click. One "Start" button. |
| Device hears itself | Gate the mic while transmitting (already in acoustic.ts) |
| Browser audio processing | echoCancellation, noiseSuppression, autoGainControl all **false** |
| API unreachable | Code-table fallback is the base path, not the backup |
| Nothing submitted | Submit at 8:00 regardless |
