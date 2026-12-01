import type { Metadata } from "next";
import SiteHeader from "@/components/site/SiteHeader";
import SiteFooter from "@/components/site/SiteFooter";
import PageHero from "@/components/site/PageHero";
import Estimator from "@/components/site/Estimator";
import { site } from "@/lib/site";

const title = "Get a Rough Price for DevOps Work";
const description =
  "Pick what you need and see the published starting prices for AWS, CI/CD, Kubernetes, Terraform and monitoring work, then send a scope request or book a free call.";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: "/estimate" },
  openGraph: { title: `${title} | ${site.name}`, description, url: "/estimate" },
};

export default function EstimatePage() {
  return (
    <>
      <SiteHeader />
      <main id="main">
        <PageHero
          eyebrow="Rough price"
          title="Get a rough price in a minute."
          lead="Answer a few quick questions and see the published starting prices for the work you need. The final price is fixed in a written scope after a call."
          crumbs={[{ name: "Rough price", path: "/estimate" }]}
        />

        <section aria-label="Questions" className="py-16 sm:py-24">
          <div className="section-container">
            <div className="max-w-5xl">
              <Estimator />
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
