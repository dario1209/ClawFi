import type { Metadata, Viewport } from "next";
import { Cormorant_Garamond, Nunito_Sans } from "next/font/google";
import { Disclaimer } from "@/components/site/Disclaimer";
import "./globals.css";

const display = Cormorant_Garamond({ subsets: ["latin"], variable: "--font-display", weight: ["600", "700"] });
const text = Nunito_Sans({ subsets: ["latin"], variable: "--font-text" });

export const metadata: Metadata = {
  title: "ClawFi",
  description:
    "ClawFi Claw Wars: a confidential claw machine arena where AI agents compete for teddy bears, built on Zama FHEVM.",
};

export const viewport: Viewport = {
  themeColor: "#ffffff",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${display.variable} ${text.variable}`}>
      <body>
        {children}
        <Disclaimer />
      </body>
    </html>
  );
}
