import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import NginxChecker from "@/components/tools/NginxChecker";
import { site } from "@/lib/site";
import type { Faq } from "@/lib/faq";

const title = "Nginx Config Checker and Location Tester";
const description =
  "Paste an nginx config to find what breaks it: syntax, proxy_pass slashes, lost headers, WebSockets, TLS. Get a corrected file and test where any URL goes.";
const path = "/tools/nginx-config-checker";

const faqs: Faq[] = [
  {
    q: "Does this replace nginx -t?",
    a: "No. nginx -t runs your own nginx version with its modules and opens the certificates and included files, so run it before every reload. It only says whether nginx will start, though. This page also finds settings that nginx accepts but that send requests to the wrong place, drop headers or expose files.",
  },
  {
    q: "What does the slash at the end of proxy_pass do?",
    a: "With a path after the host, even a single slash, nginx replaces the part that matched the location with it: location /api/ and proxy_pass http://app:3000/ turn /api/users into /users. Without one, the app gets /api/users unchanged. End both with a slash, or neither.",
  },
  {
    q: "Which location block wins in nginx?",
    a: "An exact match (=) wins at once. Otherwise nginx remembers the longest prefix that fits, then tries the regex locations in the order they are written, and the first one that matches wins. If none does, or the prefix has ^~, the longest prefix is used. The order of prefix locations in the file does not matter.",
  },
  {
    q: "Why does nginx return 502 Bad Gateway?",
    a: "nginx could not get a valid answer from the app behind proxy_pass. The app is not running, listens on another port, or crashed while answering. In a container, 127.0.0.1 means the nginx container itself, so use the name of the app's service instead. The error log names the address nginx tried.",
  },
];

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

export default function NginxPage() {
  return (
    <ToolShell
      slug="nginx-config-checker"
      lead="Paste your nginx configuration to find what stops it from starting, sends requests to the wrong place or leaves something open. Get the corrected file, then test where any URL ends up."
      description={description}
      faqs={faqs}
      notesHeading="What it checks, and what each error means"
      notes={[
        {
          title: "Errors that stop nginx",
          body: (
            <>
              A missing semicolon, a block that is never closed, a misspelled directive, or one in the wrong block. nginx
              often reports these on a later line, such as <code>unexpected end of file</code>; the checker names the line
              that caused it. It also knows the rules people trip over: no path in <code>proxy_pass</code> inside a regex
              location, no port on an <code>upstream</code> name, no unquoted <code>{"{ }"}</code> in a regex.
            </>
          ),
        },
        {
          title: "404 or a double slash from the app",
          body: (
            <>
              <code>location /api</code> with <code>proxy_pass http://app:3000/</code> turns <code>/api/users</code> into{" "}
              <code>{"//users"}</code>. The request tester shows the address your app is really asked for, so you can see it
              before you reload.
            </>
          ),
        },
        {
          title: "502 Bad Gateway",
          body: (
            <>
              nginx reached nothing, or got no valid answer. Look in <code>/var/log/nginx/error.log</code>:{" "}
              <code>connect() failed (111: Connection refused)</code> means the app is not listening there, and{" "}
              <code>host not found in upstream</code> means the name is wrong. If nginx runs in a container,{" "}
              <code>127.0.0.1</code> is that container. Behind an AWS load balancer, a 502 that comes and goes is often the
              keep-alive timeout: see <Link href="/blog/alb-502-bad-gateway-keep-alive">this article</Link>.
            </>
          ),
        },
        {
          title: "413 Request Entity Too Large",
          body: (
            <>
              nginx refuses bodies over 1 MB unless <code>client_max_body_size</code> allows more. Set it in the{" "}
              <code>server</code> block, or only in the location that takes uploads.
            </>
          ),
        },
        {
          title: "Headers that disappear",
          body: (
            <>
              <code>add_header</code> and <code>proxy_set_header</code> come from one level only. One{" "}
              <code>add_header</code> in a location switches off every one from the server block, including{" "}
              <code>Strict-Transport-Security</code>. The corrected file repeats them where they were lost.
            </>
          ),
        },
        {
          title: "A folder that is open to everyone",
          body: (
            <>
              <code>location /static</code> with <code>alias /var/www/static/;</code> also serves{" "}
              <code>/static../</code>, which is one folder up. One slash at the end of the location closes it. The checker
              also looks for hidden files such as <code>.git</code>, folder listings and redirects built with{" "}
              <code>$uri</code>.
            </>
          ),
        },
        {
          title: "WebSockets that will not connect",
          body: (
            <>
              nginx does not pass <code>Upgrade</code> and <code>Connection</code> on by itself, and versions before
              1.29.7 also need <code>proxy_http_version 1.1</code>. A connection that drops after a minute is{" "}
              <code>proxy_read_timeout</code>, which is 60 seconds.
            </>
          ),
        },
        {
          title: "What this tool does not cover",
          body: (
            <>
              It reads the text you paste and nothing else. It cannot open included files (paste the output of{" "}
              <code>nginx -T</code> for that), check that certificates and folders exist, or know which modules you have.
              Changes that can alter how your site behaves wait for your tick and say what to check. Always finish with{" "}
              <code>nginx -t</code>.
            </>
          ),
        },
      ]}
    >
      <NginxChecker />
    </ToolShell>
  );
}
