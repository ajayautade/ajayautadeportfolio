// DRAFT: written for review on 2026-11-30; check every claim before publishing.
import type { PostMeta } from "@/lib/posts";
import CodeBlock from "@/components/site/CodeBlock";
import { A, Callout, H2, Prose, type Heading } from "@/components/blog/Prose";

export const meta: PostMeta = {
  slug: "how-this-site-is-built",
  title: "How this site is built: the pipeline, headers and checks behind it",
  seoTitle: "How this site is built: pipeline, headers, checks",
  description:
    "The CI pipeline, security headers, tests and privacy choices behind this site, with the files they live in, so you can check each one yourself.",
  date: "2026-11-30",
  updated: "2026-12-27",
  tags: ["CI/CD", "GitHub Actions", "Security"],
  readingMinutes: 7,
  service: "ci-cd-automation",
  cta: "Does your own pipeline only build, with nothing checking what it ships? I can go through it and add the checks that fit your project.",
  summary:
    "This site is a Next.js app whose pages are built ahead of time and served with a strict set of security headers. Every pull request runs lint, a type check, unit tests, a production build and a phone-layout check of every sitemap page. What you paste into the tools stays in your browser.",
};

export const headings: Heading[] = [
  { id: "why-write-this", title: "Why write this up" },
  { id: "the-stack", title: "The stack and the build" },
  { id: "headers", title: "Security headers" },
  { id: "ci", title: "The CI pipeline" },
  { id: "tests", title: "What the tests cover" },
  { id: "search", title: "Search engines and AI assistants" },
  { id: "privacy", title: "Privacy choices" },
  { id: "design", title: "Design system and phones" },
  { id: "check-it", title: "How to check it yourself" },
];

const csp = `
const contentSecurityPolicy = [
  "default-src 'self'",
  \`script-src 'self' 'unsafe-inline'\${isDev ? " 'unsafe-eval'" : ""}\`,
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data:",
  // ...
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "upgrade-insecure-requests",
].join("; ");
`;

const ci = `
permissions:
  contents: read

jobs:
  check:
    name: Lint, types, tests, build, phone layout
    runs-on: ubuntu-latest
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      # setup-node, pinned the same way
      - run: npm ci
      - run: npm run lint
      - run: npm run typecheck
      - run: npm test
      - run: npm run build
`;

const indexnow = `
on: deployment_status

jobs:
  indexnow:
    if: github.event.deployment_status.state == 'success' && github.event.deployment.environment == 'Production'
    timeout-minutes: 5
    steps:
      # checkout and setup-node, pinned to SHAs
      - run: node scripts/indexnow.mjs --since "$(date -u -d '2 days ago' +%F)"
`;

export default function Article() {
  return (
    <Prose>
      <p>
        I sell pipelines, security reviews and automation. A fair question from anyone thinking of hiring me is
        whether I do the same on my own work. This article walks through how this site is built and checked, file by
        file. Nothing here needs taking on trust: each part can be seen in the page source, in the response headers,
        or in the files named below.
      </p>

      <H2 id="why-write-this">Why write this up</H2>
      <p>
        A personal site is a small project. It still has the same needs as a client&apos;s app: it should build the
        same way every time, a broken change should be caught before it goes live, and it should not leak what
        visitors type into it. These are the parts I set up for clients on a{" "}
        <A href="/services/ci-cd-automation">CI/CD project</A>, at a smaller scale.
      </p>

      <H2 id="the-stack">The stack and the build</H2>
      <p>
        The site is a Next.js app written in TypeScript and styled with Tailwind CSS. Articles, services, projects
        and tag pages list their paths with <code>generateStaticParams</code> and set{" "}
        <code>dynamicParams = false</code>, so they are built ahead of time and any other path is a 404. The content
        comes from plain data files in <code>src/lib</code>, not a database.
      </p>
      <p>
        <code>next.config.ts</code> sets <code>output: &quot;standalone&quot;</code>, which makes Next.js write a
        self-contained server. The <code>Dockerfile</code> uses that in three stages: one installs dependencies with{" "}
        <code>npm ci</code>, one builds, and the last copies only the standalone output, the static files and{" "}
        <code>public</code> into a <code>node:20-alpine</code> image that runs as a non-root user. The{" "}
        <A href="/privacy">privacy page</A> names Vercel as the host, and the layout loads Vercel Analytics. The
        Docker image means the same build can run anywhere a container runs, if that ever needs to change.
      </p>

      <H2 id="headers">Security headers</H2>
      <p>
        Every response carries a set of security headers, defined in the <code>headers()</code> function in{" "}
        <code>next.config.ts</code>: <code>Content-Security-Policy</code>, <code>Strict-Transport-Security</code>,{" "}
        <code>X-Frame-Options: SAMEORIGIN</code>, <code>X-Content-Type-Options: nosniff</code>,{" "}
        <code>Referrer-Policy: strict-origin-when-cross-origin</code>, a <code>Permissions-Policy</code> that turns
        off the camera, microphone, geolocation and browsing topics, and{" "}
        <code>Cross-Origin-Opener-Policy: same-origin</code>.
      </p>
      <p>The Content Security Policy is built from a list, so each directive can carry its own reason:</p>
      <CodeBlock lang="ts" title="next.config.ts (excerpt)" code={csp} />
      <p>
        The policy allows only what the site loads: its own files, its self-hosted fonts, Web3Forms for the two
        forms, Vercel Analytics, and two services that stay switched off until they are configured: Umami for
        cookieless analytics and Buttondown for the newsletter form. <code>&apos;unsafe-eval&apos;</code> is only
        added on the development server,
        which needs it for React Fast Refresh.
      </p>
      <Callout title="The trade-off I chose">
        <p>
          <code>&apos;unsafe-inline&apos;</code> stays in <code>script-src</code>. The pages are prerendered as
          static HTML that includes Next.js&apos;s inline bootstrap scripts. The alternative is a nonce created per
          request, and that would force every page to render on each request instead of being served from the CDN. I
          kept the static pages and wrote the reason into the config, next to the line, so the next person to read it
          does not have to guess.
        </p>
      </Callout>

      <H2 id="ci">The CI pipeline</H2>
      <p>
        <code>.github/workflows/ci.yml</code> runs on every pull request, and by hand when I want it to. It does not run
        again on <code>main</code>: the pull request was just checked, and the host builds <code>main</code> itself and
        keeps the old version live if that fails. It does not deploy anything; it only checks. One job runs five steps in order, and a failure stops the rest:
      </p>
      <CodeBlock lang="yaml" title=".github/workflows/ci.yml (excerpt)" code={ci} />
      <p>A few details in that file are worth copying into any workflow:</p>
      <ul>
        <li>
          <strong>Actions are pinned to commit SHAs</strong>, with the version tag in a comment. A tag can be moved to
          different code; a SHA cannot.
        </li>
        <li>
          <strong>Permissions are read-only.</strong> The job gets <code>contents: read</code> and nothing else, and
          checkout runs with <code>persist-credentials: false</code> so the token is not left in the git config.
        </li>
        <li>
          <strong>Every job has a timeout</strong>, so a hung step fails after 20 minutes instead of running until
          GitHub&apos;s default limit.
        </li>
        <li>
          <strong>A newer push cancels the older run</strong> on the same branch, through a{" "}
          <code>concurrency</code> group.
        </li>
      </ul>
      <p>
        The last step starts the production build and runs <code>scripts/mobile-audit.mjs</code>. It reads the
        sitemap and opens every page, plus a missing one for the 404 page, at 320, 375 and 414 pixels wide in Chrome.
        It fails the build if anything sticks out past the edge of the screen, if a button is under 44 pixels tall,
        or if a text input is under 16 pixels, which makes iOS Safari zoom in when you tap it.
      </p>
      <p>
        A second workflow, <code>.github/workflows/indexnow.yml</code>, runs after a successful production deploy. It
        runs <code>scripts/indexnow.mjs</code>, which reads the live sitemap and tells the IndexNow search engines
        (Bing among them) which pages changed in the last two days.
      </p>
      <CodeBlock lang="yaml" title=".github/workflows/indexnow.yml (excerpt)" code={indexnow} />
      <p>
        The script checks that the key file is live on the site before it sends anything, and has a{" "}
        <code>--dry-run</code> flag that prints the list without sending it. Vercel also calls a small route once a day
        that sends the same list, so new pages are announced even when no workflow runs.
      </p>
      <p>
        Both workflow files pass the site&apos;s own{" "}
        <A href="/tools/github-actions-workflow-checker">GitHub Actions workflow checker</A> with no findings. You can
        paste your own workflows into it; it flags problems such as unpinned actions, broad permissions and missing
        timeouts. If your pipeline talks to AWS, my article on{" "}
        <A href="/blog/github-actions-aws-oidc-terraform">GitHub Actions to AWS with OIDC</A> covers removing the
        long-lived keys.
      </p>

      <H2 id="tests">What the tests cover</H2>
      <p>
        The unit tests use Vitest and live next to the code in <code>src/lib</code>. They test the logic behind the{" "}
        <A href="/tools">free tools</A> without the UI: the calculators for CIDR subnets, cron expressions, Kubernetes
        resources and AWS costs, and the checkers and explainers for GitHub Actions workflows, Dockerfiles, IAM
        policies, OIDC trust policies, Kubernetes manifests and Terraform plans. They also cover the rough price
        estimate and the conversion of my working hours into other time zones. Keeping the maths in plain functions,
        outside the components, is what makes this possible. The phone-layout check above covers the pages
        themselves.
      </p>

      <H2 id="search">Search engines and AI assistants</H2>
      <p>
        Each page sets its own title, description and canonical URL. Structured data is written by{" "}
        <code>src/components/site/JsonLd.tsx</code>, which escapes <code>&lt;</code> so the JSON cannot close its
        own script tag. The full description of me as a person is on the home and about pages. Other pages refer to
        it with <code>personRef</code>, which carries the type, name and URL as well as the <code>@id</code>.
        Search engines do not follow an <code>@id</code> to another URL, so a bare reference would leave the author of
        every article without a name.
      </p>
      <p>
        <code>src/app/sitemap.ts</code> builds the sitemap from the same data files as the pages, so a new article,
        service, project or tool is added to it without anyone remembering to. <code>/llms.txt</code> and{" "}
        <code>/llms-full.txt</code> are plain-text indexes for AI assistants, built by <code>src/lib/llms.ts</code>{" "}
        from those files too. Nothing in them is written only for crawlers.
      </p>
      <p>
        Each article also opens with an &ldquo;In short&rdquo; box: two or three sentences that answer the question
        first. The same text is used in <code>/llms.txt</code>, so what an assistant quotes is what a reader sees.
      </p>

      <H2 id="privacy">Privacy choices</H2>
      <p>
        The tools do their work in your browser. People paste account IDs, IAM policies and Dockerfiles into them,
        and the tool code makes no network request to get a result. The one exception is the{" "}
        <A href="/tools/github-repository-checkup">GitHub repository checkup</A>: your browser asks GitHub for the public
        files it checks, and neither the repository&apos;s name nor its files pass through this site. When you share a tool result, <code>src/lib/share.ts</code> puts the inputs in the URL
        hash (the part after <code>#</code>), never in the query string. Browsers do not send the hash to the server,
        so it does not reach the host or the analytics either. When a shared link is opened,{" "}
        <code>src/components/tools/ResultActions.tsx</code> reads the hash once, fills in the tool, and removes the
        hash from the address bar.
      </p>
      <p>
        Analytics events go through one function in <code>src/lib/track.ts</code>. The event names are a fixed list,
        such as <code>tool_used</code> and <code>contact_submitted</code>, and the file states that their properties
        never carry names, emails or message text. If the analytics call fails, the page carries on.
      </p>

      <H2 id="design">Design system and phones</H2>
      <p>
        The look is written down in <code>DESIGN.md</code> and built from tokens in{" "}
        <code>src/app/globals.css</code>: colours, a type scale and a single 4px corner radius. Two rules there matter most on
        phones. Data tables stack below 640 pixels, so each row becomes a small block with a label beside each value
        and no column is hidden off the edge. Small controls and standalone links get a 44-pixel hit area on touch
        screens without changing how they look on a desktop. The CI check above makes sure both still hold.
      </p>

      <H2 id="check-it">How to check it yourself</H2>
      <ul>
        <li>
          Open your browser&apos;s developer tools, reload this page, and look at the response headers of the
          document request.
        </li>
        <li>View the page source and search for <code>application/ld+json</code> to see the structured data.</li>
        <li>
          Open <code>/llms.txt</code> and <code>/sitemap.xml</code> on this site.
        </li>
        <li>
          Share a result from any <A href="/tools">tool</A> and look at the link: the inputs are after the{" "}
          <code>#</code>.
        </li>
      </ul>
      <p>
        None of this is unusual. It is a short list of checks that run on every change, so problems are found by the
        pipeline instead of by visitors. If you want to see what a written handover from me looks like, the{" "}
        <A href="/sample-deliverables">sample deliverables</A> page has examples, and <A href="/pricing">pricing</A>{" "}
        lists what a pipeline project costs.
      </p>
    </Prose>
  );
}
