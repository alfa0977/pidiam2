import type { Metadata } from "next";
import { Toaster } from "sonner";
import "./globals.css";

export const metadata: Metadata = {
  title: "PIDIAM — P&ID Digitalization & Animated Learning",
  description:
    "Digitize engineering P&ID drawings into DEXPI models, infer operational states, solve hydraulics and render animated training scenarios.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="dark">
      <body className="antialiased">
        {children}
        <Toaster
          theme="dark"
          position="bottom-right"
          toastOptions={{
            style: {
              background: "oklch(0.17 0.028 258)",
              border: "1px solid oklch(0.28 0.03 258)",
              color: "oklch(0.93 0.01 258)",
            },
          }}
        />
      </body>
    </html>
  );
}
