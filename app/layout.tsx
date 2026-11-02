import type { Metadata, Viewport } from "next";
import { Poppins } from "next/font/google";
import { Press } from "@/components/Press";
import { StoreProvider } from "@/lib/store";
import "./globals.css";

const poppins = Poppins({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "AthleteVision",
  description: "Offline-first fitness assessment for SAI physical fitness tests.",
  applicationName: "AthleteVision",
  appleWebApp: {
    capable: true,
    title: "AthleteVision",
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#f4f1eb",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className={poppins.className}>
        <StoreProvider>
          <Press />
          {children}
        </StoreProvider>
      </body>
    </html>
  );
}
