# ajayautade.com

The website of Ajay Autade, Cloud & DevOps Engineer: services, pricing, project case studies, a blog and a free infrastructure checkup.

Built with Next.js 16 (App Router), React 19, TypeScript and Tailwind CSS 4. Every page is prerendered as static HTML.

## Run it

```bash
npm install
npm run dev            # http://localhost:3000
npm run lint
npm run typecheck
npm test               # unit tests for the calculators, checkers and content (Vitest)
npm run build && npm start
npm run audit:mobile   # every sitemap page at 320, 375 and 414px; needs the site running (BASE_URL, default :3000)
npm run indexnow       # after a deploy: tell Bing which pages changed (--since YYYY-MM-DD, --dry-run)
```

GitHub Actions (`.github/workflows/ci.yml`) runs lint, types, tests, the build and the phone-layout check on pull requests, and by hand from the Actions tab. It does not run on `main`, so before pushing straight to `main` run the same checks on your computer:

```bash
npm run lint && npm run typecheck && npm test && npm run build
```

Requires Node.js 20 or newer. A `Dockerfile` builds the standalone output for container hosting.

## Pages

| Route | What it is |
|---|---|
| `/` | Home |
| `/services`, `/services/[id]` | Overview and one page per service |
| `/pricing`, `/estimate` | Prices in USD, and a rough-price page that matches needs to them |
| `/sample-deliverables` | An example scope, review and handover README |
| `/projects`, `/projects/[slug]` | Case studies, written from each repo's README |
| `/blog`, `/blog/[slug]`, `/blog/tag/[tag]`, `/feed.xml` | Articles, topic pages and RSS |
| `/tools`, `/tools/[tool]` | Free browser tools, listed in `src/lib/tools.ts`, most with a shareable result link |
| `/about`, `/contact`, `/certifications`, `/deep-dives` | Background and contact |
| `/privacy`, `/terms`, `/refund-policy`, `/shipping-policy` | Policies |
| `/llms.txt`, `/llms-full.txt`, `/sitemap.xml` | Generated from the data files for search engines and AI assistants |
| `/api/indexnow` | Called once a day by Vercel (`vercel.json`) to tell Bing and others which pages changed. Production only |

## Where content lives

| File | Holds |
|---|---|
| `src/lib/site.ts` | Name, legal name, phone, address, email, navigation |
| `src/lib/pricing.ts` | Prices |
| `src/lib/legal.ts` | Payment, refund and delivery terms shared by the policy pages |
| `src/lib/services.ts` | The six services, process steps and FAQ |
| `src/lib/projects.ts` | Project case studies |
| `src/lib/posts.ts`, `src/content/posts/*.tsx` | Blog articles |
| `src/lib/tools.ts` | The free tools. Set `updated` when a tool changes: it is shown on the page and used in the sitemap |
| `src/lib/topics.ts` | Titles and introductions of the larger topic pages |
| `src/lib/checkup.ts` | Checkup questions |
| `src/lib/booking.ts` | Days and hours offered in the "Book a call" calendar |
| `src/lib/data.ts` | Skills, experience, certifications |

To add an article: create a file in `src/content/posts/`, then register it in `src/lib/posts.ts` and `src/content/posts/index.ts`. Tag pages, the RSS feed, the sitemap and the share image follow automatically.

## Before applying to a payment gateway

Fill in `street` and `postalCode` in `src/lib/site.ts`. They appear on the Contact page and the policy pages once set.

Payments use two providers, listed in `paymentProcessors` in `src/lib/legal.ts` (the policy pages read from there):

- **Stripe** for card payments from outside India. New Indian accounts are invite-only and need a registered business (a sole proprietorship with Udyam registration works); Stripe in India does not take UPI.
- **Razorpay** for payments from India, including UPI.

Once an account is approved, create a Payment Link for the 60-minute session (Stripe in USD, Razorpay in INR) and put its URL in `paidSessionPaymentLinks` in `src/lib/site.ts`. Each provider's button appears on the Pricing page once its link is set; with both empty the page sends people to the contact form. Project invoices can be sent from either dashboard, so they need no site change.

## Environment

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_GSC_VERIFICATION` | Google Search Console verification token (optional) |

## Design

The visual system is documented in `src/app/globals.css`: a black opening stage, a white reading surface, 4px corners, and one accent colour used sparingly.
