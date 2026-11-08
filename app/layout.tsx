import type { Metadata, Viewport } from "next";
import { Poppins } from "next/font/google";
import { Press } from "@/components/Press";
import { LanguageProvider } from "@/lib/i18n";
import { StoreProvider } from "@/lib/store";
import "./globals.css";

const poppins = Poppins({
  subsets: ["latin", "devanagari"],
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
  themeColor: "#080d08",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {process.env.NODE_ENV === "production" ? (
          // Network calls may only reach the app itself. MediaPipe Tasks 1.2 posts usage logs to
          // odml.pa.googleapis.com every minute and has no switch for it; this blocks that, so the
          // app makes no outside connection at all. (Not in dev: hot reload needs its socket.)
          <meta httpEquiv="Content-Security-Policy" content="connect-src 'self' blob: data:" />
        ) : null}
        {/* Applies the saved sunlight theme before the first paint (see ThemeSwitch). */}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{if(localStorage.getItem("athletevision.theme")==="sun")document.documentElement.setAttribute("data-theme","sun")}catch(e){}`,
          }}
        />
      </head>
      <body className={poppins.className}>
        <LanguageProvider>
          <StoreProvider>
            <Press />
            {children}
          </StoreProvider>
        </LanguageProvider>
      </body>
    </html>
  );
}
