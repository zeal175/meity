import type { Metadata, Viewport } from "next";
import { Manrope } from "next/font/google";
import { Press } from "@/components/Press";
import { StoreProvider } from "@/lib/store";
import "./globals.css";

const manrope = Manrope({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "AthleteVision",
  description: "Offline-first fitness assessment for SAI physical fitness tests.",
  applicationName: "AthleteVision",
  appleWebApp: {
    capable: true,
    title: "AthleteVision",
    statusBarStyle: "black-translucent",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#1a1a1a",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={manrope.className}>
        <StoreProvider>
          <Press />
          {children}
        </StoreProvider>
      </body>
    </html>
  );
}
