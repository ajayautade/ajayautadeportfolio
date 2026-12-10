#!/usr/bin/env node
/**
 * Builds public/data/iam-actions.json, the action list the IAM policy explainer uses to expand
 * wildcards, spot typos and find privilege-escalation paths.
 *
 * Source: the AWS Service Authorization Reference in machine-readable form.
 *   https://docs.aws.amazon.com/service-authorization/latest/reference/service-reference.html
 *   https://servicereference.us-east-1.amazonaws.com/  (list of services, each with a JSON URL)
 *
 * Each action's access level comes from its Annotations.Properties flags. They can overlap, so the
 * most sensitive one wins: IsPermissionManagement (p), IsTaggingOnly (t), IsWrite (w), IsList (l).
 * An action with none of them set reads data without changing it, which is the reference's Read
 * level (r). An action the reference has not annotated is stored as unknown (u).
 *
 * Output format, kept small because the page downloads it:
 *   { "generated": "YYYY-MM-DD", "source": "...", "services": { "s3": "rGetObject wPutObject ...", ... } }
 * Each service is one space-separated string; every entry is a one-letter level code followed by
 * the action name as AWS spells it.
 *
 * Run it from the repository root:   npm run iam-actions
 */
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const INDEX = "https://servicereference.us-east-1.amazonaws.com/";
const OUT = path.join(process.cwd(), "public", "data", "iam-actions.json");
const CONCURRENCY = 12;

function levelOf(action) {
  const p = action.Annotations?.Properties;
  if (!p) return "u";
  if (p.IsPermissionManagement) return "p";
  if (p.IsTaggingOnly) return "t";
  if (p.IsWrite) return "w";
  if (p.IsList) return "l";
  return "r";
}

async function getJson(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      if (attempt >= 3) throw err;
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
}

async function main() {
  const index = await getJson(INDEX);
  if (!Array.isArray(index)) throw new Error("The service list is not an array.");
  const services = {};
  let next = 0;
  let actions = 0;

  async function worker() {
    while (next < index.length) {
      const entry = index[next++];
      if (typeof entry?.service !== "string" || typeof entry?.url !== "string") continue;
      if (!entry.url.startsWith(INDEX)) throw new Error(`Unexpected URL for ${entry.service}: ${entry.url}`);
      const data = await getJson(entry.url);
      const list = (data.Actions ?? [])
        .filter((a) => typeof a?.Name === "string" && /^[\w-]+$/.test(a.Name))
        .map((a) => `${levelOf(a)}${a.Name}`)
        .sort((a, b) => a.slice(1).localeCompare(b.slice(1)));
      if (list.length > 0) {
        services[entry.service.toLowerCase()] = list.join(" ");
        actions += list.length;
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const sorted = Object.fromEntries(Object.keys(services).sort().map((k) => [k, services[k]]));
  const file = {
    generated: new Date().toISOString().slice(0, 10),
    source: "AWS Service Authorization Reference, https://servicereference.us-east-1.amazonaws.com/",
    services: sorted,
  };
  await mkdir(path.dirname(OUT), { recursive: true });
  const text = JSON.stringify(file);
  await writeFile(OUT, `${text}\n`);
  console.log(`${Object.keys(sorted).length} services, ${actions} actions, ${text.length} bytes -> ${path.relative(process.cwd(), OUT)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
