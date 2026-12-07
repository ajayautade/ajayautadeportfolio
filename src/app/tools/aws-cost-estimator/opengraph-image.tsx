import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "EC2 pricing and EKS cost calculator, a free tool by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Free tool", title: "EC2 pricing and EKS cost calculator", detail: "Monthly cost, line by line, from AWS's published prices." });
}
