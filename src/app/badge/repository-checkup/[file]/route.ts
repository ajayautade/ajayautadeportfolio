import { badgeSvg } from "@/lib/repo-checkup";

// One static image per score, 0.svg to 100.svg, made at build time: a badge in a busy README costs
// a CDN file, never a function call. The score is only what the visitor's own checkup showed.
export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return Array.from({ length: 101 }, (_, score) => ({ file: `${score}.svg` }));
}

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  return new Response(badgeSvg(Number.parseInt(file, 10)), {
    headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "public, max-age=86400" },
  });
}
