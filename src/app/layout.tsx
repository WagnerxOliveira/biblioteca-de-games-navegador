import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Navbar } from "@/components/layout/Navbar";
import { PwaRegistrar } from "@/components/layout/PwaRegistrar";

export const metadata: Metadata = {
  title: "ArcadeVault — Biblioteca & Emulação de Games no Navegador (Zero-Download)",
  description:
    "Jogue NES, Super Nintendo, Game Boy Advance, PlayStation 1 e PlayStation 2 instantaneamente no navegador com WebAssembly, Streaming HTTP 206 Range no Cloudflare R2 e Cloud Saves seguros.",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: "/icons/icon.svg",
    apple: "/icons/icon.svg",
  },
};

export const viewport: Viewport = {
  themeColor: "#05070e",
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>): React.ReactElement {
  return (
    <html lang="pt-BR" className="dark">
      <body className="min-h-screen bg-[#05070e] font-sans text-slate-100 antialiased selection:bg-cyan-400 selection:text-slate-950">
        <PwaRegistrar />
        <Navbar />
        {children}
      </body>
    </html>
  );
}
