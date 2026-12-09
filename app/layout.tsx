import type { Metadata, Viewport } from "next";
import { Poppins } from "next/font/google";
import { AppBoot } from "@/components/AppBoot";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Press } from "@/components/Press";
import { ToastProvider } from "@/components/Toast";
import { LanguageProvider } from "@/lib/i18n";
import { StoreProvider } from "@/lib/store";
import "./globals.css";

/**
 * Poppins across the shell:
 * Medium (500) titles, Regular (400) kickers, Light (300) ledes / supporting copy.
 */
const poppins = Poppins({
  subsets: ["latin", "latin-ext"],
  weight: ["300", "400", "500", "600", "700"],
  display: "swap",
  variable: "--font-sans",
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
    <html lang="en" className={poppins.variable} suppressHydrationWarning>
      <head>
        {process.env.NODE_ENV === "production" ? (
          <meta httpEquiv="Content-Security-Policy" content="connect-src 'self' blob: data:" />
        ) : null}
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var p=localStorage.getItem("athletevision.palette"),a=localStorage.getItem("athletevision.appearance"),t=localStorage.getItem("athletevision.theme");if(!p&&!a&&t){if(t==="aura")p="aura";else if(t==="sun")a="light"}if(p==="aura")document.documentElement.setAttribute("data-palette","aura");if(a==="light")document.documentElement.setAttribute("data-appearance","light")}catch(e){}`,
          }}
        />
      </head>
      <body className={poppins.className}>
        <LanguageProvider>
          <StoreProvider>
            <ToastProvider>
              <ErrorBoundary>
                <Press />
                <AppBoot>{children}</AppBoot>
              </ErrorBoundary>
            </ToastProvider>
          </StoreProvider>
        </LanguageProvider>
      </body>
    </html>
  );
}
