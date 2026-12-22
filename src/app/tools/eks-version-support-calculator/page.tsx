import type { Metadata } from "next";
import Link from "next/link";
import ToolShell from "@/components/tools/ToolShell";
import EksVersionSupport from "@/components/tools/EksVersionSupport";
import { site } from "@/lib/site";
import type { Faq } from "@/lib/faq";

const title = "EKS Version Support Dates and Cost Calculator";
const description =
  "Free EKS version calculator: end of standard and extended support for each Kubernetes version, days left, what extended support costs and the upgrade path.";
const path = "/tools/eks-version-support-calculator";

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: path },
  openGraph: { title: `${title} | ${site.name}`, description, url: path },
};

const faqs: Faq[] = [
  {
    q: "How long is a Kubernetes version supported on EKS?",
    a: "26 months from its release on EKS: 14 months of standard support, then 12 months of extended support at a higher price. AWS announces the end of standard support for a version at least 60 days in advance.",
  },
  {
    q: "How much does EKS extended support cost?",
    a: "$0.60 an hour per cluster instead of $0.10, so $0.50 an hour extra. Over a 730-hour month that is $438.00 instead of $73.00. The fee is per cluster and does not depend on the number of nodes.",
  },
  {
    q: "What happens when EKS extended support ends?",
    a: "EKS upgrades the control plane to the oldest version it still supports. AWS gives no time for it and sends no notice before the upgrade. Managed node groups and self-managed nodes stay on the old version, and you update them and the add-ons yourself.",
  },
  {
    q: "Can I turn off EKS extended support?",
    a: "Yes, while the cluster runs a version in standard support: set the upgrade policy's supportType to STANDARD. EKS then upgrades the cluster at the end of standard support instead of charging the fee. Once a cluster is in extended support the setting cannot be changed until you upgrade to a version in standard support.",
  },
];

const ext = { target: "_blank", rel: "noopener noreferrer" } as const;

export default function EksVersionSupportPage() {
  return (
    <ToolShell
      slug="eks-version-support-calculator"
      lead="Pick your Kubernetes version to see when support ends on EKS, what extended support adds to the bill, and the upgrades that get you out of it."
      description={description}
      notesHeading="How EKS version support works"
      faqs={faqs}
      notes={[
        {
          title: "Two phases, one price jump",
          body: (
            <>
              Standard support lasts 14 months from the day a version is released on EKS. Extended support covers the next 12.{" "}
              <a href="https://docs.aws.amazon.com/eks/latest/userguide/kubernetes-versions.html" {...ext}>
                Billing for it
              </a>{" "}
              starts at 00:00 UTC on the day standard support ends, for every cluster still on that version. My{" "}
              <Link href="/blog/eks-cluster-cost-per-month">EKS pricing article</Link> shows how that compares with the rest of a
              small cluster&rsquo;s bill.
            </>
          ),
        },
        {
          title: "Set the upgrade policy",
          body: (
            <>
              <code>EXTENDED</code> keeps the version and pays. <code>STANDARD</code> lets EKS upgrade the cluster when standard
              support ends. To change it, run{" "}
              <code>aws eks update-cluster-config --name my-cluster --upgrade-policy supportType=STANDARD</code>, or set{" "}
              <code>upgrade_policy</code> with <code>support_type</code> in Terraform.{" "}
              <a href="https://docs.aws.amazon.com/eks/latest/userguide/view-upgrade-policy.html" {...ext}>
                It only works
              </a>{" "}
              while the version is in standard support. <code>STANDARD</code> suits test clusters; in production, an upgrade
              you schedule is safer than one you don&rsquo;t.
            </>
          ),
        },
        {
          title: "One minor version at a time",
          body: (
            <>
              The{" "}
              <a href="https://docs.aws.amazon.com/eks/latest/userguide/update-cluster.html" {...ext}>
                update guide
              </a>{" "}
              only allows the next minor version, so going from 1.32 to 1.35 is three control plane upgrades. The{" "}
              <a href="https://kubernetes.io/releases/version-skew-policy/" {...ext}>
                version skew policy
              </a>{" "}
              lets a kubelet be up to three minor versions older than the API server, which is what decides when nodes must
              move. AWS advises bringing managed and Fargate nodes to the control plane version before each upgrade.
            </>
          ),
        },
        {
          title: "Rolling back",
          body: (
            <>
              After an in-place upgrade you can{" "}
              <a href="https://docs.aws.amazon.com/eks/latest/userguide/rollback-cluster.html" {...ext}>
                roll back
              </a>{" "}
              one minor version within 7 days. Going back to a version in extended support needs the <code>EXTENDED</code>{" "}
              policy first. A cluster that EKS upgraded at the end of extended support cannot be rolled back.
            </>
          ),
        },
        {
          title: "Check for removed APIs first",
          body: (
            <>
              A minor version can stop serving old API versions. Paste your YAML into the{" "}
              <Link href="/tools/kubernetes-manifest-checker">Kubernetes manifest checker</Link> to find them, and read the
              cluster&rsquo;s upgrade insights in the EKS console.
            </>
          ),
        },
        {
          title: "What this does not include",
          body: (
            <>
              Only the cluster fee, in US dollars before tax, from the AWS Price List. Nodes, load balancers and NAT gateways are
              in the <Link href="/tools/aws-cost-estimator">EKS cost calculator</Link>. EKS on Outposts and the China and GovCloud
              regions are not covered.
            </>
          ),
        },
      ]}
    >
      <EksVersionSupport />
    </ToolShell>
  );
}
