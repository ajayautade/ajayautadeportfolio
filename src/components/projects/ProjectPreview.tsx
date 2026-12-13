import {
  Archive, ChevronDown, ChartSpline, Database, FileCode2, Globe, Router, Server, Terminal,
  Activity, Boxes, Box, Cloud, Container, Film, GitBranch, Monitor,
  Network, Package, RefreshCw, Workflow, type LucideIcon,
} from "lucide-react";
import type { DiagramAccent, Project } from "@/lib/projects";

function Station({ x, y, icon: Icon, label, accent }: {
  x: number;
  y: number;
  icon: LucideIcon;
  label: string;
  accent: DiagramAccent;
}) {
  return (
    <g transform={`translate(${x} ${y})`} style={{ color: `var(--art-${accent})` }}>
      <path d="M-26 0 0 12 26 0v6L0 18-26 6Z" fill="currentColor" />
      <path d="M0 12 26 0v6L0 18Z" opacity=".3" />
      <path d="M-26 0 0-12 26 0 0 12Z" fill="var(--color-bg)" stroke="currentColor" />
      <path d="M-26 0 0-12 26 0 0 12Z" fill="currentColor" opacity=".15" />
      <Icon className="station-icon" x={-13} y={-26} size={26} strokeWidth={1.7} fill="var(--color-bg)" />
      <text y="35" fill="var(--color-text)">{label}</text>
    </g>
  );
}

function Arrow({ path, x, y }: { path: string; x: number; y: number }) {
  return (
    <g stroke="var(--color-text-secondary)" fill="none" strokeWidth="1.4">
      <path d={path} />
      <path className="flow-pulse" d={path} pathLength="100" stroke="var(--art-magenta)" strokeWidth="2.5" opacity="0" />
      <path transform={`translate(${x} ${y})`} d="M-5-4 0 0-5 4" />
    </g>
  );
}

type Step = [label: string, icon: LucideIcon];
const flows: Record<string, [Step, Step, Step]> = {
  "notes-app-django": [["Browser", Globe], ["Nginx", Router], ["Django", Server]],
  "gitops-argocd-deployment": [["GitHub", GitBranch], ["Argo CD", RefreshCw], ["EKS", Boxes]],
  "s3-database-backup-automation": [["SQL dump", Database], ["tar.gz", Archive], ["S3", Cloud]],
  "aws-3tier-architecture": [["AWS ALB", Router], ["Flask", Server], ["MySQL", Database]],
  "k8s-predictscale": [["Metrics", Activity], ["Forecast", ChartSpline], ["Scale", Boxes]],
  "terraform-templates": [["Edit", FileCode2], ["Init + plan", Terminal], ["Apply", Cloud]],
  "kind-voting-app": [["Git", GitBranch], ["Argo CD", RefreshCw], ["kind", Boxes]],
  "chat-app": [["React", Monitor], ["Node.js", Server], ["MongoDB", Database]],
};

export default function ProjectPreview({ project }: { project: Project }) {
  const preview = renderDiagram(project.slug);
  if (!preview) return null;

  return (
    <details className="project-preview group mt-6 max-w-md">
      <summary className="block cursor-pointer list-none touch-manipulation [&::-webkit-details-marker]:hidden">
        {preview}
        <span className="flex min-h-12 items-center gap-2 text-sm font-medium text-text-primary">
          How it works<span className="sr-only"> for {project.title}</span>
          <ChevronDown aria-hidden="true" size={16} className="motion-safe:transition-transform group-open:rotate-180" />
        </span>
      </summary>
      <p className="border-l-2 border-primary pl-4 text-sm leading-relaxed text-text-secondary">
        {project.diagram.description}
      </p>
    </details>
  );
}

function renderDiagram(slug: string) {
  switch (slug) {
    case "mlops-sentiment-analyzer":
      return (
        <Preview>
          <title>GitHub Actions builds a Docker image and updates the manifest. Argo CD deploys to EKS. Prometheus collects metrics from EKS.</title>
          <Station x={38} y={36} icon={Workflow} label="Actions" accent="violet" />
          <Station x={119} y={36} icon={Container} label="Docker" accent="amber" />
          <Station x={200} y={36} icon={RefreshCw} label="Argo CD" accent="magenta" />
          <Station x={281} y={36} icon={Boxes} label="EKS" accent="olive" />
          {[38, 119, 200].map(x => <Arrow key={x} path={`M${x + 29} 36h23`} x={x + 52} y={36} />)}
          <path d="M281 80v23H216" stroke="var(--art-olive)" strokeDasharray="4 3" fill="none" />
          <Activity x={96} y={92} size={22} color="var(--art-olive)" />
          <text x={169} y={107}>Prometheus</text>
        </Preview>
      );
    case "moviesmonkey":
      return (
        <Preview>
          <title>React app delivered through CI/CD to Kubernetes. Prometheus collects metrics for Grafana.</title>
          <Station x={42} y={36} icon={Film} label="React" accent="magenta" />
          <Station x={151} y={36} icon={GitBranch} label="CI/CD" accent="violet" />
          <Station x={260} y={36} icon={Network} label="Kubernetes" accent="olive" />
          <Arrow path="M72 36h49" x={121} y={36} />
          <Arrow path="M181 36h49" x={230} y={36} />
          <path d="M260 80v23H226" stroke="var(--art-amber)" strokeDasharray="4 3" fill="none" />
          <Activity x={18} y={92} size={22} color="var(--art-amber)" />
          <text x={132} y={107}>Prometheus + Grafana</text>
        </Preview>
      );
    case "end-to-end-cicd-pipeline":
      return (
        <Preview height={150}>
          <title>CI builds one Docker image for local Kubernetes on kind and AWS ECS Fargate via ECR.</title>
          <Station x={34} y={68} icon={Package} label="Build" accent="violet" />
          <Station x={127} y={68} icon={Box} label="Docker" accent="amber" />
          <Arrow path="M64 68h33" x={97} y={68} />
          <Arrow path="M157 68h29V29h46" x={232} y={29} />
          <Arrow path="M186 68v37h46" x={232} y={105} />
          <Station x={262} y={29} icon={Monitor} label="Local kind" accent="olive" />
          <Station x={262} y={105} icon={Cloud} label="ECS Fargate" accent="magenta" />
        </Preview>
      );
    default: {
      const steps = flows[slug];
      if (!steps) return null;
      const accents = ["violet", "magenta", "olive"] as const;
      return (
        <Preview height={84}>
          <title>{steps.map(([label]) => label).join(" → ")}</title>
          {steps.map(([label, icon], i) => (
            <Station key={label} x={46 + i * 114} y={36} icon={icon} label={label} accent={accents[i]} />
          ))}
          <Arrow path="M76 36h54" x={130} y={36} />
          <Arrow path="M190 36h54" x={244} y={36} />
        </Preview>
      );
    }
  }
}

function Preview({ children, height = 120 }: { children: React.ReactNode; height?: number }) {
  return (
    <svg
      role="img"
      viewBox={`0 0 320 ${height}`}
      className="w-full font-mono"
      textAnchor="middle"
      fontSize="13"
      fill="var(--color-text)"
    >
      {children}
    </svg>
  );
}
