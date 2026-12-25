import path from "node:path";
import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

/*
 * Content Security Policy.
 * - No 'unsafe-eval' in production. Only the dev server needs eval, for React Fast Refresh.
 * - 'unsafe-inline' stays for scripts: the pages are prerendered as static HTML with Next's inline
 *   bootstrap scripts, and the alternative, a per-request nonce, would force every page to render
 *   on each request instead of being served from the CDN.
 * - Everything else is limited to what the site actually loads: its own files, self-hosted fonts
 *   (next/font), Web3Forms for the two forms, Vercel Analytics, Umami Cloud analytics (only loaded
 *   when site.umamiWebsiteId is set), Buttondown for the newsletter form, and GitHub's API and raw
 *   files for the repository checkup (src/lib/github-repo.ts) and the workflow checker's commit lookup
 *   (src/lib/action-pins.ts).
 * If you add a third-party script, image host or API, add it to the matching directive here.
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' https://cloud.umami.is${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data:",
  "object-src 'none'",
  "frame-src 'none'",
  `connect-src 'self' https://api.web3forms.com https://vitals.vercel-insights.com https://va.vercel-scripts.com https://cloud.umami.is https://api-gateway.umami.dev https://api.github.com https://raw.githubusercontent.com${isDev ? " ws:" : ""}`,
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "form-action 'self' https://api.web3forms.com https://buttondown.com",
  "upgrade-insecure-requests",
].join("; ");

const nextConfig: NextConfig = {
  output: "standalone",
  trailingSlash: false,
  turbopack: {
    root: path.resolve(__dirname),
  },
  // Serve AVIF first, then WebP, sized per device
  images: { formats: ["image/avif", "image/webp"] },
  async redirects() {
    return [
      {
        source: "/pipeline",
        destination: "/deep-dives",
        permanent: true,
      },
      {
        source: "/screening",
        destination: "/hire",
        permanent: true,
      },
      {
        source: "/credentials",
        destination: "/certifications",
        permanent: true,
      },
      {
        source: "/certificates",
        destination: "/certifications",
        permanent: true,
      },
      {
        source: "/refunds",
        destination: "/refund-policy",
        permanent: true,
      },
      {
        source: "/cancellation-policy",
        destination: "/refund-policy",
        permanent: true,
      },
      {
        source: "/refund",
        destination: "/refund-policy",
        permanent: true,
      },
      {
        source: "/privacy-policy",
        destination: "/privacy",
        permanent: true,
      },
      {
        source: "/terms-and-conditions",
        destination: "/terms",
        permanent: true,
      },
      {
        source: "/delivery-policy",
        destination: "/shipping-policy",
        permanent: true,
      },
      // The resume is no longer published on the site; it is shared by email on request.
      ...["/resume", "/coverletter", "/resume.pdf", "/ajay_autade_devops_9545034120.pdf"].map((source) => ({
        source,
        destination: "/about",
        permanent: true,
      })),
    ];
  },
  // Security headers
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          // Prevents clickjacking from other sites
          {
            key: "X-Frame-Options",
            value: "SAMEORIGIN",
          },
          // Prevents MIME-type sniffing attacks
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          // Controls how much referrer information is shared
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          // Blocks access to browser features you don't use
          {
            key: "Permissions-Policy",
            value:
              "camera=(), microphone=(), geolocation=(), browsing-topics=()",
          },
          // Force HTTPS for 1 year (Vercel already does this, but defense-in-depth)
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains; preload",
          },
          // Content Security Policy — controls what resources can load. Built in contentSecurityPolicy above.
          {
            key: "Content-Security-Policy",
            value: contentSecurityPolicy,
          },
          // Keeps other sites' windows from getting a handle on this one (window.opener)
          {
            key: "Cross-Origin-Opener-Policy",
            value: "same-origin",
          },
          // Lets the browser resolve link targets' DNS ahead of a click
          {
            key: "X-DNS-Prefetch-Control",
            value: "on",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
