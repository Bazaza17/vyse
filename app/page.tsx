// app/page.tsx
// The pitch. The working product lives at /console.
//
// Deliberately short. The demo is the argument; this page only has to make
// someone want to open it.

import Link from "next/link";
import Globe from "@/components/Globe";

export const metadata = {
  title: "VYSE — encrypted coordination, no network",
};

export default function Landing() {
  return (
    <main className="relative flex min-h-dvh flex-col overflow-hidden">
      {/* Ornament, behind everything, never in the way of the words. */}
      {/* Sits right-of-centre and bleeds off the edge, so the headline always
          has clean dark space to sit on. */}
      <Globe className="absolute top-1/2 right-[-18%] h-[min(105vh,105vw)] w-[min(105vh,105vw)] -translate-y-1/2 sm:right-[-8%]" />
      {/* Keeps type legible over the wireframe without hiding it. */}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-void via-void/80 to-transparent" />

      <header className="relative z-10 flex items-center gap-3 px-6 py-6 sm:px-10">
        <span className="text-lg font-bold tracking-[0.35em] text-signal">
          VYSE
        </span>
        <span className="ml-auto text-[11px] tracking-[0.2em] text-dim">
          ENCRYPTED COORDINATION · NO NETWORK
        </span>
      </header>

      <div className="relative z-10 flex flex-1 items-center px-6 sm:px-10">
        <div className="max-w-2xl">
          <h1 className="text-5xl leading-[1.05] text-fg sm:text-7xl">
            When the towers go down,
            <br />
            <span className="text-signal">they still talk.</span>
          </h1>

          <p className="mt-6 max-w-md text-base leading-relaxed text-dim sm:text-lg">
            Responders coordinate over sound. No cell, no wifi, no pairing.
            Nine bytes cross the room and the agent on the other side turns
            them back into a decision.
          </p>

          <div className="mt-10 flex flex-wrap items-center gap-x-5 gap-y-4">
            <Link
              href="/console"
              className="min-h-14 rounded-md border-2 border-signal bg-signal/20 px-8 py-4 text-base font-bold tracking-[0.2em] text-signal transition-colors duration-150 hover:bg-signal/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
            >
              OPEN CONSOLE
            </Link>
            <a
              href="https://github.com/Bazaza17/vyse"
              className="text-[11px] tracking-[0.2em] text-dim transition-colors hover:text-fg"
            >
              SOURCE →
            </a>
          </div>
        </div>
      </div>

      <footer className="relative z-10 flex flex-wrap items-center gap-x-8 gap-y-2 px-6 pb-10 pl-16 sm:pl-10 text-[11px] tracking-[0.15em] text-dim sm:px-10">
        <span>
          <span className="text-signal tabular-nums">9 B</span> PER REPORT
        </span>
        <span>
          <span className="text-signal tabular-nums">1.5s</span> TO CROSS A ROOM
        </span>
        <span>
          <span className="text-signal tabular-nums">0</span> INFRASTRUCTURE
        </span>
      </footer>
    </main>
  );
}
