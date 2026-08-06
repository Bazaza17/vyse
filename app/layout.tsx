import type { Metadata, Viewport } from "next";
import "./globals.css";

// No next/font — the build must not need the network. The venue wifi will die.

export const metadata: Metadata = {
  title: "VYSE — coordination without networks",
  description:
    "Two devices coordinate over sound. No wifi, no Bluetooth, no pairing. An agent on each device compresses meaning into a packet and expands it on the other side.",
};

export const viewport: Viewport = {
  themeColor: "#08090b",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col">{children}</body>
    </html>
  );
}
