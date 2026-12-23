/**
 * /llms.txt and /llms-full.txt, built from the same data files as the pages and the sitemap,
 * so a new service, project, article or tool shows up here without anyone remembering to.
 * Format: https://llmstxt.org (H1, a blockquote summary, then sections of link lists).
 *
 * Everything here is copied from src/lib/*: nothing is written only for crawlers,
 * so what an assistant quotes is what a visitor reads on the page.
 */
import { absoluteUrl, site } from "./site";
import { services, process, faqs } from "./services";
import { hireFaqs, hirePath, hireRoles } from "./hire";
import { pricingFaqs } from "./pricing-faq";
import { projects } from "./projects";
import { lastModified, posts } from "./posts";
import { tools, toolPath } from "./tools";
import { currency, priceForService, priceItems, priceLabel, supportPlan, supportPriceLabel } from "./pricing";

/** The article's answer-first summary when it has one, otherwise its description. */
const postLine = (post: (typeof posts)[number]) => post.summary ?? post.description;

const link = (title: string, path: string, note?: string) =>
  `- [${title}](${absoluteUrl(path)})${note ? `: ${note}` : ""}`;

function header(): string[] {
  return [
    `# ${site.name}, ${site.role}`,
    "",
    `> ${site.description}`,
    "",
    `${site.name} is a freelance ${site.role} based in ${site.location}, working remotely with teams anywhere. ` +
      `He takes on fixed-scope projects for startups and small teams without a dedicated DevOps person, and is also open to full-time roles. ` +
      `Prices are published in ${currency}; a free 30-minute intro call is the usual first step.`,
  ];
}

function contact(): string[] {
  return [
    "## Contact",
    "",
    link("Contact form", "/contact", "the fastest way to start; a free 30-minute call can also be booked from any page"),
    `- Email: ${site.email}`,
    `- Phone: ${site.phone}`,
    `- GitHub: ${site.github}`,
    `- LinkedIn: ${site.linkedin}`,
  ];
}

/** The index: one line per page, grouped. */
export function buildLlmsTxt(): string {
  const lines = [
    ...header(),
    "",
    "## Hire",
    "",
    link("Hire me", "/hire", "for a fixed-scope project or for a role; both remote"),
    ...hireRoles.map((role) => link(role.heading, hirePath(role.id), role.summary)),
    "",
    "## Services",
    "",
    ...services.map((service) => {
      const price = priceForService(service.id);
      return link(service.title, `/services/${service.id}`, `${service.summary}${price ? ` ${priceLabel(price)}.` : ""}`);
    }),
    link("Pricing", "/pricing", "every published price, what a \"from\" price means, and how payment works"),
    link("Rough price", "/estimate", "pick what you need and see the published starting prices for it"),
    link("Sample deliverables", "/sample-deliverables", "an example written scope, infrastructure review and handover README"),
    "",
    "## Articles",
    "",
    ...posts.map((post) => link(post.title, `/blog/${post.slug}`, postLine(post))),
    "",
    "## Projects",
    "",
    ...projects.map((project) => link(project.title, `/projects/${project.slug}`, project.summary)),
    "",
    "## Free tools",
    "",
    "All run in the browser; nothing typed into them is stored or sent. The repository checkup is the one that goes online: the browser asks GitHub for the public repository's files.",
    "",
    ...tools.map((tool) => link(tool.title, toolPath(tool.slug), tool.summary)),
    "",
    ...contact(),
    "",
    "## Optional",
    "",
    link("Full text for language models", "/llms-full.txt", "services, prices, projects and article outlines in one file"),
    link("About", "/about", "background, skills and how he works"),
    link("Certifications", "/certifications"),
    link("Blog RSS feed", "/feed.xml"),
    link("Privacy Policy", "/privacy"),
    link("Terms & Conditions", "/terms"),
    link("Cancellation & Refund Policy", "/refund-policy"),
  ];
  return `${lines.join("\n")}\n`;
}

const bullets = (items: readonly string[]) => items.map((item) => `- ${item}`);

/** The same pages with their substance inlined, for assistants that read one file. */
export function buildLlmsFullTxt(): string {
  const lines: string[] = [...header(), ""];

  lines.push("## How a project works", "");
  process.forEach((step, i) => lines.push(`${i + 1}. ${step.title}: ${step.text}`));
  lines.push("", "## Questions clients ask", "");
  faqs.forEach((faq) => lines.push(`### ${faq.q}`, "", faq.a, ""));

  lines.push("## Who to hire for what", "");
  hireRoles.forEach((role) => {
    lines.push(`### ${role.heading}`, "", `Source: ${absoluteUrl(hirePath(role.id))}`, "", role.lead, "");
    role.faqs.forEach((faq) => lines.push(`**${faq.q}** ${faq.a}`, ""));
  });
  hireFaqs.forEach((faq) => lines.push(`**${faq.q}** ${faq.a}`, ""));

  lines.push("## Prices", "", `All amounts in ${currency}. Source: ${absoluteUrl("/pricing")}`, "");
  priceItems.forEach((item) => lines.push(`- ${item.title}: ${priceLabel(item)}. ${item.covers}`));
  lines.push(`- ${supportPlan.title}: ${supportPriceLabel()}. ${supportPlan.covers}`);
  lines.push("", "## Questions about paying", "");
  pricingFaqs.forEach((faq) => lines.push(`### ${faq.q}`, "", faq.a, ""));

  lines.push("## Services", "");
  services.forEach((service) => {
    const price = priceForService(service.id);
    lines.push(
      `### ${service.title}`,
      "",
      `Source: ${absoluteUrl(`/services/${service.id}`)}${price ? ` · ${priceLabel(price)}` : ""}`,
      "",
      service.intro,
      "",
      "What it includes:",
      ...bullets(service.includes),
      "",
      "Problems it fixes:",
      ...bullets(service.problems),
      "",
      "Approach:",
      ...bullets(service.approach),
      "",
      "Deliverables:",
      ...bullets(service.deliverables),
      "",
      `Tools: ${service.tools.join(", ")}`,
      "",
    );
  });

  lines.push("## Articles", "");
  posts.forEach((post) => {
    lines.push(
      `### ${post.title}`,
      "",
      `Source: ${absoluteUrl(`/blog/${post.slug}`)} · published ${post.date}, updated ${lastModified(post)} · ${post.tags.join(", ")}`,
      "",
      ...(post.summary ? [post.summary, ""] : []),
      post.description,
      "",
    );
  });

  lines.push("## Projects", "");
  projects.forEach((project) => {
    lines.push(
      `### ${project.title}`,
      "",
      `Case study: ${absoluteUrl(`/projects/${project.slug}`)} · Source: ${project.repoUrl}`,
      "",
      project.summary,
      "",
      `The problem: ${project.problem}`,
      "",
      ...project.overview.flatMap((paragraph) => [paragraph, ""]),
      `Stack: ${project.stack.join(", ")}`,
      "",
    );
    if (project.decisions.length) {
      lines.push("Decisions:", ...project.decisions.map((d) => `- ${d.title}: ${d.body}`), "");
    }
    if (project.challenges?.length) {
      lines.push("Problems met and how they were fixed:", ...project.challenges.map((c) => `- ${c.title}: ${c.problem} Fix: ${c.fix}`), "");
    }
  });

  lines.push("## Free tools", "");
  tools.forEach((tool) => lines.push(`- ${tool.title} (${absoluteUrl(toolPath(tool.slug))}): ${tool.summary}`));
  lines.push("", ...contact());

  return `${lines.join("\n")}\n`;
}
