import { getHireRole, hireRoles } from "@/lib/hire";
import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "Hire Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export function generateStaticParams() {
  return hireRoles.map((role) => ({ role: role.id }));
}

export default async function Image({ params }: { params: Promise<{ role: string }> }) {
  const role = getHireRole((await params).role);
  return ogImage({ eyebrow: "Hire me", title: role?.heading ?? "Hire me", detail: role?.summary });
}
