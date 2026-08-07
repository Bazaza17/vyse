// app/page.tsx
// The pitch. The working product lives at /console.
//
// Static and server-rendered on purpose: this page must load on a venue wifi
// that is actively failing, which is the same argument the page is making.

import Link from "next/link";

export const metadata = {
  title: "VYSE — coordination without networks",
};

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <div className="border-l border-edge pl-4">
      <div className="text-3xl font-bold tabular-nums text-signal sm:text-4xl">
        {value}
      </div>
      <div className="mt-1 text-[11px] leading-snug tracking-[0.15em] text-dim">
        {label}
      </div>
    </div>
  );
}

function Step({
  n,
  title,
  body,
}: {
  n: string;
  title: string;
  body: string;
}) {
  return (
    <li className="relative border-t border-edge pt-4">
      <span className="text-[11px] tabular-nums tracking-[0.2em] text-signal">
        {n}
      </span>
      <h3 className="mt-2 text-lg text-fg">{title}</h3>
      <p className="mt-2 text-sm leading-relaxed text-dim">{body}</p>
    </li>
  );
}

export default function Landing() {
  return (
    <main className="mx-auto w-full max-w-5xl px-6 py-16 sm:py-24">
      {/* ------------------------------------------------------------ hero */}
      <header>
        <div className="flex items-center gap-3">
          <span className="text-xl font-bold tracking-[0.35em] text-signal">
            VYSE
          </span>
          <span className="h-px flex-1 bg-edge" />
          <Link
            href="/console"
            className="text-[11px] tracking-[0.2em] text-dim transition-colors hover:text-fg"
          >
            CONSOLE →
          </Link>
        </div>

        <p className="mt-16 text-[11px] tracking-[0.25em] text-signal">
          ENCRYPTED COORDINATION · NO NETWORK
        </p>

        <h1 className="mt-4 text-4xl leading-[1.1] text-fg sm:text-6xl">
          When the towers go down,
          <br />
          <span className="text-signal">they still talk.</span>
        </h1>

        <p className="mt-6 max-w-xl text-base leading-relaxed text-dim sm:text-lg">
          VYSE coordinates responders over <strong className="text-fg">sound</strong>.
          No wifi. No cell. No Bluetooth, no pairing, no infrastructure of any
          kind — just a speaker, a microphone, and an agent on each device.
          The channel is machine-only: what crosses the room is unintelligible
          to anyone listening.
        </p>

        <div className="mt-10 flex flex-wrap items-center gap-4">
          <Link
            href="/console"
            className="min-h-14 rounded-md border-2 border-signal bg-signal/20 px-8 py-4 text-base font-bold tracking-[0.2em] text-signal transition-colors duration-150 hover:bg-signal/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
          >
            OPEN CONSOLE
          </Link>
          <span className="text-xs leading-relaxed text-dim">
            Works on any two devices.
            <br className="hidden sm:block" /> Put them both in airplane mode
            first.
          </span>
        </div>
      </header>

      {/* ----------------------------------------------------------- proof */}
      <section className="mt-24 grid grid-cols-2 gap-6 sm:grid-cols-4">
        <Stat value="9 B" label="A FULL INCIDENT REPORT, ON THE AIR" />
        <Stat value="1.5s" label="TIME TO CROSS THE ROOM" />
        <Stat value="0" label="NETWORKS REQUIRED" />
        <Stat value="8–16" label="BYTES PER SECOND OF BANDWIDTH" />
      </section>

      {/* ------------------------------------------------------- the idea */}
      <section className="mt-24">
        <h2 className="text-[11px] tracking-[0.2em] text-dim">THE CONSTRAINT</h2>
        <p className="mt-4 max-w-2xl text-xl leading-relaxed text-fg sm:text-2xl">
          Sound carries about ten bytes a second. A sentence is impossible. So
          we don&apos;t transmit meaning — we transmit a code, and the agent on
          the other side expands it.
        </p>

        <div className="mt-10 overflow-x-auto rounded-lg border border-edge bg-panel p-6">
          <pre className="min-w-max text-xs leading-loose text-dim sm:text-sm">
            <span className="text-fg">
              &quot;sector 4 cleared, 2 casualties, need medical&quot;
            </span>
            {"\n"}
            <span className="text-dim"> ↓ the agent compresses</span>
            {"\n"}
            <span className="text-2xl font-bold tracking-[0.2em] text-signal">
              {" S4|C2|MED"}
            </span>
            <span className="text-dim"> 9 bytes, 1.5 seconds of tone</span>
            {"\n"}
            <span className="text-dim"> ↓ the agent expands</span>
            {"\n"}
            <span className="text-live">
              a merged situation board, and a decision
            </span>
          </pre>
        </div>

        <p className="mt-6 max-w-2xl text-sm leading-relaxed text-dim">
          The receiving device ends up holding a picture nobody sent it. Only an
          index into one. That is the whole trick, and it is why the model is
          load-bearing rather than decorative.
        </p>
      </section>

      {/* ------------------------------------------------------- protocol */}
      <section className="mt-24">
        <h2 className="text-[11px] tracking-[0.2em] text-dim">
          WHAT&apos;S IN THE PROTOCOL
        </h2>
        <ol className="mt-8 grid gap-8 sm:grid-cols-2">
          <Step
            n="01"
            title="Acknowledgements that cost nothing"
            body="A report is held pending until something referencing that sector comes back. The far side was already going to reply, so the ack rides along — a dedicated one would burn another 1.5 seconds of tone. No answer in 8 seconds and it resends itself."
          />
          <Step
            n="02"
            title="One hop of mesh"
            body="Packets carry a time-to-live. A device that hears one rebroadcasts it, so a third device out of earshot of the sender still gets the report. Every body is remembered for 30 seconds, so nothing loops."
          />
          <Step
            n="03"
            title="A protocol that shortens itself"
            body="Once both sides have acknowledged a message, they refer to it by a two-character code derived from its contents — no negotiation packet, because both devices compute the same code from the same bytes. S2|FIRE|H becomes R|KC."
          />
          <Step
            n="04"
            title="Audible or not"
            body="Switch the carrier to ultrasound mid-operation and the link keeps running with nothing for anyone to hear. Drop to the slower band when the room is loud — measured 6 of 6 successful decodes at noise levels where the fast band manages 4."
          />
        </ol>
      </section>

      {/* ------------------------------------------------------------- cta */}
      <section className="mt-24 rounded-lg border border-edge bg-panel p-8 sm:p-12">
        <h2 className="text-2xl leading-tight text-fg sm:text-3xl">
          Open it on two devices and turn off their radios.
        </h2>
        <p className="mt-4 max-w-xl text-sm leading-relaxed text-dim">
          Nothing is paired and nothing is configured. Both devices load the
          same page, pick a role, and start listening. The only thing between
          them is air.
        </p>
        <Link
          href="/console"
          className="mt-8 inline-block min-h-14 rounded-md border-2 border-signal bg-signal/20 px-8 py-4 text-base font-bold tracking-[0.2em] text-signal transition-colors duration-150 hover:bg-signal/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
        >
          OPEN CONSOLE
        </Link>
      </section>

      <footer className="mt-16 flex flex-wrap gap-x-6 gap-y-2 border-t border-edge pt-8 text-[11px] tracking-[0.15em] text-dim">
        <span>VYSE</span>
        <span>ACOUSTIC COORDINATION</span>
        <a
          href="https://github.com/Bazaza17/vyse"
          className="ml-auto transition-colors hover:text-fg"
        >
          SOURCE →
        </a>
      </footer>
    </main>
  );
}
