import { absoluteUrl, site } from "@/lib/site";

/** Renders one schema.org JSON-LD block. Only pass data that is true and visible on the page. */
export default function JsonLd({ data }: { data: Record<string, unknown> | Record<string, unknown>[] }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}

export const personLd = {
  "@type": "Person",
  "@id": `${site.url}/#person`,
  name: site.name,
  url: site.url,
  image: absoluteUrl("/profile.png"),
  jobTitle: site.role,
  email: `mailto:${site.email}`,
  telephone: site.phone,
  address: {
    "@type": "PostalAddress",
    ...(site.street ? { streetAddress: site.street } : {}),
    ...(site.postalCode ? { postalCode: site.postalCode } : {}),
    addressLocality: site.locality,
    addressRegion: site.region,
    addressCountry: site.country,
  },
  sameAs: [site.github, site.linkedin],
  knowsAbout: [
    "Amazon Web Services",
    "DevOps",
    "Platform engineering",
    "GitOps",
    "Kubernetes",
    "Docker",
    "Terraform",
    "Helm",
    "CI/CD",
    "GitHub Actions",
    "Jenkins",
    "Argo CD",
    "Prometheus",
    "Grafana",
    "Linux",
  ],
};

/**
 * Points at the Person above from any other page. Search engines don't follow an @id
 * to another URL, so a bare { "@id" } leaves an author or provider with no name on every
 * page except / and /about. The type, name and url make it complete on its own.
 */
export const personRef = {
  "@type": "Person",
  "@id": `${site.url}/#person`,
  name: site.name,
  url: site.url,
};

export function breadcrumbLd(items: { name: string; path: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: item.name,
      item: absoluteUrl(item.path),
    })),
  };
}
