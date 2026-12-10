import type { Metadata, Viewport } from "next";
import { Inter, Martian_Mono } from "next/font/google";
import { ThemeProvider } from "next-themes";
import Script from "next/script";
import PrivateAnalytics from "@/components/site/PrivateAnalytics";
import ScrollToTop from "@/components/site/ScrollToTop";
import { site } from "@/lib/site";
import "./globals.css";

// Inter stands in for Martian Grotesk (see DESIGN.md). Both families are
// SIL Open Font License and are self-hosted by next/font at build time.
const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const martianMono = Martian_Mono({
  subsets: ["latin"],
  variable: "--font-martian-mono",
  display: "swap",
  preload: false,
});

export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: {
    default: `${site.name} — ${site.role}`,
    template: `%s — ${site.name}`,
  },
  description: site.description,
  applicationName: site.name,
  authors: [{ name: site.name, url: site.url }],
  creator: site.name,
  publisher: site.name,
  alternates: { canonical: "/", types: { "application/rss+xml": [{ url: "/feed.xml", title: `${site.name}: blog` }] } },
  openGraph: {
    type: "website",
    siteName: site.name,
    locale: "en_IN",
    url: "/",
    title: `${site.name} — ${site.role}`,
    description: site.description,
  },
  // Card type only: X falls back to each page's og:title, og:description and og:image. Setting a title here
  // would show this site-wide title on every page that does not set its own.
  twitter: {
    card: "summary_large_image",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  // Paste the Google Search Console token into NEXT_PUBLIC_GSC_VERIFICATION to verify the site.
  verification: process.env.NEXT_PUBLIC_GSC_VERIFICATION
    ? { google: process.env.NEXT_PUBLIC_GSC_VERIFICATION }
    : undefined,
  icons: {
    icon: [
      { url: "/favicon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/favicon-16x16.png", sizes: "16x16", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
  manifest: "/manifest.json",
  category: "technology",
};

export const viewport: Viewport = {
  themeColor: "#000000",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={`${inter.variable} ${martianMono.variable} font-sans antialiased`}>
        <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false} disableTransitionOnChange>
          {children}
        </ThemeProvider>
        <ScrollToTop />
        <PrivateAnalytics />
        {site.umamiWebsiteId && (
          // Cookieless analytics that also records the conversion events (see src/lib/track.ts).
          <Script
            src="https://cloud.umami.is/script.js"
            data-website-id={site.umamiWebsiteId}
            data-do-not-track="true"
            data-exclude-search="true"
            data-exclude-hash="true"
            strategy="afterInteractive"
          />
        )}
      </body>
    </html>
  );
}
