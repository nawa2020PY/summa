import type { Metadata } from "next";
import { Fraunces, Manrope } from "next/font/google";
import { HideNextDevtools } from "@/components/summa/hide-next-devtools";
import { WhatsAppSupport } from "@/components/summa/whatsapp-support";
import { AppProviders } from "@/components/summa/providers";
import "./globals.css";

const display = Fraunces({
  subsets: ["latin"],
  variable: "--font-display",
});

const sans = Manrope({
  subsets: ["latin"],
  variable: "--font-sans",
});

export const metadata: Metadata = {
  title: "SUMMA — Contabilidad Paraguay",
  description: "Sistema contable paraguayo por suscripción",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es" className={`${display.variable} ${sans.variable} h-full overflow-hidden`}>
      <body className="h-full overflow-hidden font-sans antialiased">
        <HideNextDevtools />
        <AppProviders>{children}</AppProviders>
        <WhatsAppSupport />
      </body>
    </html>
  );
}
