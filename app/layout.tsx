import type { Metadata, Viewport } from "next";
import { Manrope } from "next/font/google";
import { AppBoot } from "@/components/AppBoot";
import { Press } from "@/components/Press";
import { ToastProvider } from "@/components/Toast";
import { LanguageProvider } from "@/lib/i18n";
import { StoreProvider } from "@/lib/store";
import "./globals.css";

const manrope = Manrope({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
  variable: "--font-manrope",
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
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#0c0c0c" },
    { media: "(prefers-color-scheme: light)", color: "#0c0c0c" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {process.env.NODE_ENV === "production" ? (
          <meta httpEquiv="Content-Security-Policy" content="connect-src 'self' blob: data:" />
        ) : null}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem("athletevision.theme");if(t==="sun"||t==="aura")document.documentElement.setAttribute("data-theme",t)}catch(e){}`,
          }}
        />
      </head>
      <body className={manrope.variable}>
        <LanguageProvider>
          <StoreProvider>
            <ToastProvider>
              <Press />
              <AppBoot>{children}</AppBoot>
            </ToastProvider>
          </StoreProvider>
        </LanguageProvider>
      </body>
    </html>
  );
}
