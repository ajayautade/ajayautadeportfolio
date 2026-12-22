import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import SiteHeader from "@/components/site/SiteHeader";
import SiteFooter from "@/components/site/SiteFooter";
import PageHero from "@/components/site/PageHero";
import CtaBand from "@/components/site/CtaBand";
import FaqSection from "@/components/site/FaqSection";
import { CIDR_TOOL, SHEET_PATH, sheetRow, sheetRows } from "@/lib/cidr-sheet";
import type { Faq } from "@/lib/faq";
import { site } from "@/lib/site";
import { getTool, toolPath } from "@/lib/tools";

const title = "CIDR Cheat Sheet: Subnet Masks and Hosts";
const description =
  "CIDR cheat sheet from /8 to /32: subnet mask, wildcard mask, total addresses, usable hosts and usable AWS subnet addresses for every prefix, on one page.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: SHEET_PATH },
  openGraph: { title: `${title} | ${site.name}`, description, url: SHEET_PATH },
};

const en = (n: number) => n.toLocaleString("en-US");
const columns = ["CIDR", "Subnet mask", "Wildcard mask", "Addresses", "Usable hosts", "Usable in AWS", "Compared with a /24"];

const [r24, r26, r27, r28] = [24, 26, 27, 28].map(sheetRow);

const faqs: Faq[] = [
  {
    q: "How many IP addresses are in a /24?",
    a: `A /24 has ${en(r24.total)} addresses, ${en(r24.usable)} of them usable by hosts, with the subnet mask ${r24.netmask}. In an AWS subnet ${en(r24.aws!)} are usable, because AWS keeps five in every subnet.`,
  },
  {
    q: "How many hosts are in a /26, /27 and /28?",
    a: `A /26 has ${r26.usable} usable hosts, a /27 has ${r27.usable} and a /28 has ${r28.usable}. In AWS subnets the numbers are ${r26.aws}, ${r27.aws} and ${r28.aws}.`,
  },
  {
    q: "What is a wildcard mask?",
    a: "The subnet mask with every bit flipped: 255.255.255.0 becomes 0.0.0.255. Cisco access lists and OSPF network statements use it to say which bits of an address may vary.",
  },
];

export default function CidrCheatSheetPage() {
  const tool = getTool(CIDR_TOOL);
  if (!tool) throw new Error(`Unknown tool: ${CIDR_TOOL}`);
  return (
    <>
      <SiteHeader />
      <main id="main">
        <PageHero
          eyebrow="Reference"
          title="CIDR cheat sheet"
          lead="Every IPv4 prefix from /32 to /8: its subnet mask, how many addresses it holds, how many hosts can use them, and how many are left in an AWS subnet."
          crumbs={[
            { name: "Tools", path: "/tools" },
            { name: tool.title, path: toolPath(CIDR_TOOL) },
            { name: "Cheat sheet", path: SHEET_PATH },
          ]}
        >
          <Link href={toolPath(CIDR_TOOL)} className="btn-primary">
            Open the calculator
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </PageHero>

        <section aria-labelledby="sheet-heading" className="py-12 sm:py-20">
          <div className="section-container max-w-6xl">
            <h2 id="sheet-heading" className="type-headline text-text-primary">
              Prefixes, masks and sizes
            </h2>
            <p className="mt-2 max-w-3xl text-text-secondary">
              Each step down in the prefix doubles the block. Select a prefix to open it in the calculator.
            </p>
            <div className="mt-6 border-t border-text-primary sm:overflow-x-auto">
              <table role="table" className="stack-table w-full text-left sm:min-w-[52rem]">
                <thead role="rowgroup">
                  <tr role="row" className="border-b border-border">
                    {columns.map((column) => (
                      <th key={column} role="columnheader" scope="col" className="py-3 pr-4 align-bottom type-eyebrow text-text-tertiary">
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody role="rowgroup" className="font-mono text-sm">
                  {sheetRows().map((row) => {
                    const cells = [row.netmask, row.wildcard, en(row.total), en(row.usable), row.aws === null ? "Not allowed" : en(row.aws), row.in24s];
                    return (
                      <tr key={row.prefix} role="row" className="border-b border-border">
                        <th role="rowheader" scope="row" className="stack-title py-2.5 pr-4 font-medium">
                          <Link href={row.href} className="text-text-primary underline decoration-primary decoration-2 underline-offset-4">
                            /{row.prefix}
                          </Link>
                        </th>
                        {cells.map((cell, i) => (
                          <td key={columns[i + 1]} role="cell" data-label={columns[i + 1]} className="py-2.5 pr-4 text-text-secondary">
                            <span>{cell}</span>
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="mt-8 max-w-3xl space-y-4 text-text-secondary [&_a]:underline [&_a]:decoration-primary [&_a]:decoration-2 [&_a]:underline-offset-4">
              <p>
                Usable hosts leaves out the network and broadcast addresses, except for a /31, where both ends of a
                point-to-point link are usable (
                <a href="https://www.rfc-editor.org/rfc/rfc3021" target="_blank" rel="noopener noreferrer">
                  RFC 3021
                </a>
                ), and a /32, which is a single host.
              </p>
              <p>
                AWS{" "}
                <a href="https://docs.aws.amazon.com/vpc/latest/userguide/subnet-sizing.html" target="_blank" rel="noopener noreferrer">
                  keeps five addresses in every subnet
                </a>{" "}
                and allows IPv4 subnets from /16 to /28, so the other sizes are marked as not allowed.
              </p>
            </div>
          </div>
        </section>

        <div className="section-container max-w-4xl pb-16 sm:pb-24">
          <FaqSection faqs={faqs} id="faq-heading" title="Questions people ask" />
        </div>

        <CtaBand />
      </main>
      <SiteFooter />
    </>
  );
}
