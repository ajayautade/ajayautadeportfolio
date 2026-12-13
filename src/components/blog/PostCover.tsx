import Image from "next/image";

export default function PostCover({ slug, className = "", eager = false }: {
  slug: string;
  className?: string;
  eager?: boolean;
}) {
  return (
    <Image
      src={`/blog/${slug}.svg`}
      alt=""
      width={640}
      height={360}
      loading={eager ? "eager" : "lazy"}
      unoptimized
      className={`aspect-video w-full ${className}`}
    />
  );
}
