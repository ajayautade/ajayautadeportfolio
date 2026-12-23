import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { projectContactHref, roleContactHref } from "@/lib/hire";

interface ProjectOrRoleProps {
  /** Heading level inside the page that uses it. */
  as?: "h2" | "h3";
  /** Link targets: straight to the form on /hire, to /hire's sections elsewhere. */
  projectHref?: string;
  roleHref?: string;
}

/** The two reasons people hire an engineer, side by side, so each reader gets their own path. */
export default function ProjectOrRole({ as: Heading = "h3", projectHref = projectContactHref, roleHref = roleContactHref }: ProjectOrRoleProps) {
  const paths = [
    {
      title: "I have a project",
      text: "A pipeline, a cluster, an AWS account or a cost review. Fixed scope, with the price agreed before you pay.",
      href: projectHref,
      action: "Get a quote",
    },
    {
      title: "I'm hiring for a role",
      text: "DevOps, cloud or platform engineer, remote. Send the job description and I'll reply with my resume.",
      href: roleHref,
      action: "Send a job description",
    },
  ];
  return (
    <ul className="grid gap-x-16 border-b border-border md:grid-cols-2 md:border-b-0">
      {paths.map((path) => (
        <li key={path.title} className="border-t border-text-primary">
          <Link href={path.href} className="group flex h-full flex-col py-7">
            <Heading className="type-headline text-text-primary">{path.title}</Heading>
            <p className="mt-3 max-w-md text-text-secondary text-pretty">{path.text}</p>
            <span className="mt-5 inline-flex items-center gap-1.5 font-medium text-text-primary underline decoration-primary decoration-2 underline-offset-4">
              {path.action}
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden="true" />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
