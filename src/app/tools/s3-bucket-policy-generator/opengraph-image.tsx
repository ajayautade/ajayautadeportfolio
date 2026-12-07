import { ogContentType, ogImage, ogSize } from "@/lib/og";

export const alt = "S3 bucket policy and CORS generator, a free tool by Ajay Autade";
export const size = ogSize;
export const contentType = ogContentType;

export default function Image() {
  return ogImage({ eyebrow: "Free tool", title: "S3 bucket policy and CORS generator", detail: "CloudFront, HTTPS only, VPC endpoints and cross-account access." });
}
