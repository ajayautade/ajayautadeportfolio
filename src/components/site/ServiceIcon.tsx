import { Activity, Boxes, Cloud, FileCode2, Gauge, Workflow } from "lucide-react";

const icons = {
  "aws-cloud-infrastructure": [Cloud, "violet"],
  "ci-cd-automation": [Workflow, "magenta"],
  "docker-kubernetes": [Boxes, "amber"],
  "infrastructure-as-code": [FileCode2, "olive"],
  "monitoring-observability": [Activity, "violet"],
  "cloud-optimization-reliability": [Gauge, "magenta"],
} as const;

export default function ServiceIcon({ id }: { id: string }) {
  if (!Object.hasOwn(icons, id)) return null;
  const [Icon, accent] = icons[id as keyof typeof icons];
  return <Icon aria-hidden="true" size={28} strokeWidth={1.6} color={`var(--art-${accent})`} />;
}
