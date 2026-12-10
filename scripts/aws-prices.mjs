#!/usr/bin/env node
/**
 * Refreshes src/lib/aws-prices.generated.json from the AWS Price List bulk files.
 *
 *   npm run prices:aws
 *   REGIONS=us-east-1 OUT=/tmp/prices.json npm run prices:aws   # a quick partial run
 *
 * Public files, no AWS account or credentials needed
 * (https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/using-ppslong.html):
 *   https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/index.json
 *     AmazonEC2  instances (on-demand), NAT gateway, gp3 volumes
 *     AmazonEKS  cluster hour and extended support
 *     AWSELB     Application Load Balancer hour and LCU
 *     AmazonVPC  public IPv4 address hour
 *     AWSComputeSavingsPlan (savingsPlan index)  Compute and EC2 Instance Savings Plans rates
 *
 * The EC2 and Savings Plans region files are around 300 MB of CSV each, so they are streamed
 * and filtered line by line; nothing large is kept in memory or written to disk.
 *
 * Kept: Linux, shared tenancy, no pre-installed software, capacity status "Used" (an instance
 * that is simply running), on-demand. Savings Plans: No Upfront, 1 and 3 years, for the same
 * usage (BoxUsage, operation RunInstances). Prices are kept exactly as AWS publishes them,
 * with trailing zeros removed. Spot prices are not in the Price List and are not fetched.
 */
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = "https://pricing.us-east-1.amazonaws.com";
const OUT = process.env.OUT || fileURLToPath(new URL("../src/lib/aws-prices.generated.json", import.meta.url));

const DEFAULT_REGIONS = [
  "us-east-1",
  "us-east-2",
  "us-west-2",
  "ca-central-1",
  "sa-east-1",
  "eu-west-1",
  "eu-west-2",
  "eu-central-1",
  "ap-south-1",
  "ap-southeast-1",
  "ap-southeast-2",
  "ap-northeast-1",
];

const REGIONS = process.env.REGIONS ? process.env.REGIONS.split(",") : DEFAULT_REGIONS;

const BURSTABLE = ["t3", "t3a", "t4g"];
const FAMILIES = [
  ...BURSTABLE,
  "m6i", "m6g", "m7i", "m7g", "m8g",
  "c6i", "c6g", "c7i", "c7g", "c8g",
  "r6i", "r6g", "r7i", "r7g", "r8g",
];
const SIZES = {
  burstable: ["micro", "small", "medium", "large", "xlarge", "2xlarge"],
  other: ["large", "xlarge", "2xlarge", "4xlarge"],
};
const wanted = new Set(
  FAMILIES.flatMap((f) => (BURSTABLE.includes(f) ? SIZES.burstable : SIZES.other).map((s) => `${f}.${s}`)),
);

const CONCURRENCY = Number(process.env.CONCURRENCY || 3);

async function json(path) {
  const res = await fetch(BASE + path);
  if (!res.ok) throw new Error(`${res.status} ${path}`);
  return res.json();
}

/** Splits one CSV line (RFC 4180 quoting, no embedded newlines in these files). */
function parseCsvLine(line) {
  const out = [];
  let i = 0;
  while (i <= line.length) {
    if (line[i] === '"') {
      let value = "";
      i++;
      for (;;) {
        const q = line.indexOf('"', i);
        if (q === -1) throw new Error("unterminated quote");
        value += line.slice(i, q);
        if (line[q + 1] === '"') {
          value += '"';
          i = q + 2;
        } else {
          i = q + 1;
          break;
        }
      }
      out.push(value);
      i++; // the comma
    } else {
      const c = line.indexOf(",", i);
      const end = c === -1 ? line.length : c;
      out.push(line.slice(i, end));
      i = end + 1;
    }
  }
  return out;
}

/**
 * Opens a price file as a Node stream. The same file is published under its version
 * (".../20261208225738/us-east-2/index.csv") and under "current"; the CDN sometimes serves one
 * of them very slowly, so if the first few MB crawl, the other address is tried instead.
 */
async function openFast(path) {
  // Only the offer files have a "current" address per region; Savings Plans region files do not.
  const alias = path.startsWith("/offers/") ? path.replace(/\/\d{14}\//, "/current/") : path;
  const candidates = alias === path ? [path] : [path, alias];
  for (const [i, candidate] of candidates.entries()) {
    const res = await fetch(BASE + candidate);
    if (!res.ok) throw new Error(`${res.status} ${candidate}`);
    const expected = Number(res.headers.get("content-length")) || 0;
    const reader = res.body.getReader();
    const head = [];
    let bytes = 0;
    let done = false;
    const start = Date.now();
    while (bytes < 8e6 && Date.now() - start < 8000) {
      const chunk = await reader.read();
      if (chunk.done) {
        done = true;
        break;
      }
      head.push(Buffer.from(chunk.value.buffer, chunk.value.byteOffset, chunk.value.byteLength));
      bytes += chunk.value.length;
    }
    const last = i === candidates.length - 1;
    if (!done && bytes < 8e6 && !last) {
      console.error(`slow download, trying ${candidates[i + 1]}`);
      await reader.cancel();
      continue;
    }
    return Readable.from(
      (async function* () {
        yield* head;
        let received = bytes;
        while (!done) {
          const chunk = await reader.read();
          if (chunk.done) break;
          received += chunk.value.byteLength;
          yield Buffer.from(chunk.value.buffer, chunk.value.byteOffset, chunk.value.byteLength);
        }
        // A dropped connection can end the stream early without an error; never use a cut-off file.
        if (expected && received !== expected) throw new Error(`${candidate}: got ${received} of ${expected} bytes`);
      })(),
    );
  }
}

/**
 * Streams a Price List CSV and calls onRow(record) for each line that passes the cheap text
 * prefilter. The first five lines are metadata (version, publication date); the sixth is the header.
 */
async function streamCsv(path, prefilter, onRow) {
  const lines = createInterface({ input: await openFast(path), crlfDelay: Infinity });
  const meta = {};
  let header = null;
  let n = 0;
  for await (const line of lines) {
    n++;
    if (n <= 5) {
      const [k, v] = parseCsvLine(line);
      meta[k] = v;
      continue;
    }
    if (!header) {
      header = parseCsvLine(line);
      continue;
    }
    if (!prefilter(line)) continue;
    const cells = parseCsvLine(line);
    const record = {};
    header.forEach((h, idx) => (record[h] = cells[idx] ?? ""));
    onRow(record);
  }
  return meta;
}

/** "0.0416000000" -> 0.0416, exactly as published. */
const price = (s) => {
  const n = Number(s);
  if (!Number.isFinite(n)) throw new Error(`bad price ${s}`);
  return n;
};

/**
 * Usage types carry a region prefix outside us-east-1 ("APS3-BoxUsage:t3.medium"; eu-west-1 uses "EU-").
 * Other prefixes, such as "TS-" for a load balancer trust store, are part of the name and are kept.
 */
const stripPrefix = (usageType) => usageType.replace(/^(?:EU|[A-Z]{3,4}\d)-/, "");

function setOnce(map, key, value, what) {
  if (map.has(key) && map.get(key) !== value) throw new Error(`two prices for ${what} ${key}: ${map.get(key)} and ${value}`);
  map.set(key, value);
}

async function ec2Region(url, region) {
  const instances = new Map();
  const specs = new Map();
  const units = new Map();
  let location = "";
  const meta = await streamCsv(
    url.replace(/\.json$/, ".csv"),
    (line) =>
      line.includes('"OnDemand"') &&
      ((line.includes("BoxUsage:") && line.includes('"RunInstances"') && line.includes('"Used"')) ||
        line.includes('NatGateway-Hours"') ||
        line.includes('NatGateway-Bytes"') ||
        line.includes('EBS:VolumeUsage.gp3"')),
    (r) => {
      if (r.TermType !== "OnDemand" || r["Region Code"] !== region || r.Currency !== "USD") return;
      const usage = stripPrefix(r.usageType);
      if (r["Location Type"] === "AWS Region") location ||= r.Location;
      if (r["Product Family"] === "Compute Instance") {
        const type = r["Instance Type"];
        if (
          !wanted.has(type) ||
          usage !== `BoxUsage:${type}` ||
          r.operation !== "RunInstances" ||
          r["Operating System"] !== "Linux" ||
          r.Tenancy !== "Shared" ||
          r["Pre Installed S/W"] !== "NA" ||
          r.CapacityStatus !== "Used" ||
          r["License Model"] !== "No License required"
        )
          return;
        setOnce(instances, type, price(r.PricePerUnit), `${region} on-demand`);
        specs.set(type, {
          vcpu: Number(r.vCPU),
          mem: Number(r.Memory.replace(/ GiB$/, "")),
          arm: /graviton/i.test(r["Physical Processor"]),
        });
      } else if (r["Product Family"] === "NAT Gateway" && r.operation === "NatGateway") {
        if (usage === "NatGateway-Hours") setOnce(units, "natH", price(r.PricePerUnit), region);
        if (usage === "NatGateway-Bytes") setOnce(units, "natGB", price(r.PricePerUnit), region);
      } else if (r["Product Family"] === "Storage" && usage === "EBS:VolumeUsage.gp3" && r["Volume API Name"] === "gp3") {
        setOnce(units, "gp3", price(r.PricePerUnit), region);
      }
    },
  );
  return { instances, specs, units, meta, location };
}

async function savingsPlansRegion(url, region) {
  // key: `${type}|${plan}` where plan is c1, c3 (Compute) or i1, i3 (EC2 Instance)
  const rates = new Map();
  const meta = await streamCsv(
    url.replace(/\.json$/, ".csv"),
    (line) => line.includes("No Upfront") && line.includes(",RunInstances,") && line.includes("BoxUsage:"),
    (r) => {
      if (
        r.DiscountedServiceCode !== "AmazonEC2" ||
        r.DiscountedOperation !== "RunInstances" ||
        r.PurchaseOption !== "No Upfront" ||
        r.LeaseContractLengthUnit !== "year" ||
        r.DiscountedRegionCode !== region ||
        r.Currency !== "USD"
      )
        return;
      const type = r.DiscountedInstanceType;
      if (!wanted.has(type) || stripPrefix(r.DiscountedUsageType) !== `BoxUsage:${type}`) return;
      const kind = { ComputeSavingsPlans: "c", EC2InstanceSavingsPlans: "i" }[r["Product Family"]];
      if (!kind || !["1", "3"].includes(r.LeaseContractLength)) return;
      setOnce(rates, `${type}|${kind}${r.LeaseContractLength}`, price(r.DiscountedRate), `${region} savings plan`);
    },
  );
  return { rates, meta };
}

/** Small offers (EKS, ELB, VPC): a few hundred KB per region, read whole. */
async function smallOffer(url, region, pick) {
  const units = new Map();
  await streamCsv(url.replace(/\.json$/, ".csv"), (line) => line.includes('"OnDemand"'), (r) => {
    if (r.TermType !== "OnDemand" || r["Region Code"] !== region || r.Currency !== "USD") return;
    pick(r, stripPrefix(r.usageType), (key, v) => setOnce(units, key, v, region));
  });
  return units;
}

const MAPS = ["instances", "specs", "units", "eks", "elb", "vpc"];
const toCache = (r) =>
  JSON.stringify({ ...r, ...Object.fromEntries(MAPS.map((k) => [k, [...r[k]]])), sp: { meta: r.sp.meta, rates: [...r.sp.rates] } });
const fromCache = (text) => {
  const r = JSON.parse(text);
  for (const k of MAPS) r[k] = new Map(r[k]);
  r.sp.rates = new Map(r.sp.rates);
  return r;
};

async function pool(items, size, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await fn(items[i], i);
      }
    }),
  );
  return results;
}

async function main() {
  const index = await json("/offers/v1.0/aws/index.json");
  const ec2 = index.offers.AmazonEC2;
  const [ec2Index, eksIndex, elbIndex, vpcIndex, spIndex] = await Promise.all([
    json(ec2.currentRegionIndexUrl),
    json(index.offers.AmazonEKS.currentRegionIndexUrl),
    json(index.offers.AWSELB.currentRegionIndexUrl),
    json(index.offers.AmazonVPC.currentRegionIndexUrl),
    json(ec2.currentSavingsPlanIndexUrl),
  ]);
  const spByRegion = Object.fromEntries(spIndex.regions.map((r) => [r.regionCode, r.versionUrl]));

  // Finished regions are kept in a temporary folder per Price List version, so a run cut off by
  // the network resumes where it stopped instead of downloading every region again.
  const version = (url) => url.match(/\/(\d{14})\//)?.[1] ?? "x";
  const cacheDir = join(tmpdir(), `aws-prices-${version(ec2Index.regions["us-east-1"].currentVersionUrl)}-${version(spByRegion["us-east-1"])}`);
  await mkdir(cacheDir, { recursive: true });

  const perRegion = await pool(REGIONS, CONCURRENCY, async (region) => {
    const file = join(cacheDir, `${region}.json`);
    const cached = await readFile(file, "utf8").then(fromCache, () => null);
    if (cached) return cached;
    for (let attempt = 1; ; attempt++) {
      try {
        const result = await fetchRegion(region);
        await writeFile(file, toCache(result));
        return result;
      } catch (err) {
        if (attempt >= 4) throw err;
        console.error(`${region}: ${err.message}; retrying (${attempt})`);
        await new Promise((r) => setTimeout(r, 5000 * attempt));
      }
    }
  });

  async function fetchRegion(region) {
    const t0 = Date.now();
    const [e, sp, eks, elb, vpc] = await Promise.all([
      ec2Region(ec2Index.regions[region].currentVersionUrl, region),
      savingsPlansRegion(spByRegion[region], region),
      smallOffer(eksIndex.regions[region].currentVersionUrl, region, (r, usage, set) => {
        if (usage === "AmazonEKS-Hours:perCluster" && r.operation === "CreateOperation") set("eks", price(r.PricePerUnit));
        if (usage === "AmazonEKS-Hours:extendedSupport") set("eksExtra", price(r.PricePerUnit));
      }),
      smallOffer(elbIndex.regions[region].currentVersionUrl, region, (r, usage, set) => {
        if (r.operation !== "LoadBalancing:Application" || r["Product Family"] !== "Load Balancer-Application") return;
        if (usage === "LoadBalancerUsage") set("alb", price(r.PricePerUnit));
        if (usage === "LCUUsage") set("lcu", price(r.PricePerUnit));
      }),
      smallOffer(vpcIndex.regions[region].currentVersionUrl, region, (r, usage, set) => {
        if (usage === "PublicIPv4:InUseAddress") set("ip4", price(r.PricePerUnit));
      }),
    ]);
    if (e.instances.size === 0 || sp.rates.size === 0) throw new Error("no instance prices or Savings Plans rates found");
    console.error(`${region}: ${e.instances.size} instance types, ${sp.rates.size} Savings Plans rates (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
    return { region, ...e, sp, eks, elb, vpc };
  }

  const regions = perRegion.map(({ region, location, units, eks, elb, vpc }) => {
    const u = Object.fromEntries([...units, ...elb, ...vpc]);
    for (const key of ["natH", "natGB", "gp3", "alb", "lcu", "ip4"]) if (u[key] === undefined) throw new Error(`${region}: no ${key}`);
    if (!eks.has("eks") || !eks.has("eksExtra")) throw new Error(`${region}: no EKS cluster price`);
    // Extended support is charged on top of the standard cluster hour.
    const eksExt = Math.round((eks.get("eks") + eks.get("eksExtra")) * 1e10) / 1e10;
    return { id: region, label: location, eks: eks.get("eks"), eksExt, natH: u.natH, natGB: u.natGB, alb: u.alb, lcu: u.lcu, ip4: u.ip4, gp3: u.gp3 };
  });

  const order = (a, b) => {
    const [fa, sa] = a.split(".");
    const [fb, sb] = b.split(".");
    const sizes = ["micro", "small", "medium", "large", "xlarge", "2xlarge", "4xlarge"];
    return FAMILIES.indexOf(fa) - FAMILIES.indexOf(fb) || sizes.indexOf(sa) - sizes.indexOf(sb);
  };
  const names = [...new Set(perRegion.flatMap((r) => [...r.instances.keys()]))].sort(order);
  const col = (fn) => perRegion.map((r) => fn(r) ?? null);
  const types = names.map((name) => {
    const spec = perRegion.find((r) => r.specs.has(name)).specs.get(name);
    const row = { n: name, v: spec.vcpu, m: spec.mem, a: spec.arm ? "arm" : "x86", od: col((r) => r.instances.get(name)) };
    for (const plan of ["c1", "c3", "i1", "i3"]) row[plan] = col((r) => (r.instances.has(name) ? r.sp.rates.get(`${name}|${plan}`) : undefined));
    return row;
  });

  const publication = (metas) => metas.map((m) => m["Publication Date"]).sort().at(-1);
  const data = {
    asOf: new Date().toISOString().slice(0, 10),
    source: {
      ec2: publication(perRegion.map((r) => r.meta)),
      savingsPlans: publication(perRegion.map((r) => r.sp.meta)),
    },
    regions,
    types,
  };

  const missing = FAMILIES.filter((f) => !names.some((n) => n.startsWith(`${f}.`)));
  if (missing.length) console.error(`Not published in these regions: ${missing.join(", ")}`);

  await writeFile(OUT, serialize(data));
  console.error(`Wrote ${OUT}: ${types.length} instance types × ${REGIONS.length} regions`);
}

/** One line per region and per instance type: compact, and a refresh shows as a readable diff. */
function serialize(data) {
  const { regions, types, ...head } = data;
  const lines = Object.entries(head).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`);
  lines.push(`  "regions": [\n${regions.map((r) => `    ${JSON.stringify(r)}`).join(",\n")}\n  ]`);
  lines.push(`  "types": [\n${types.map((t) => `    ${JSON.stringify(t)}`).join(",\n")}\n  ]`);
  return `{\n${lines.join(",\n")}\n}\n`;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
