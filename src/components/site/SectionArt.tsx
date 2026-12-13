// Exploded isometric views, drawn on the same 2:1 grid as the project platforms.
const colors = { projects: "#ad80ff", services: "#fa65bf", tools: "#d3e94a", blog: "#ff9e55" };
type Section = keyof typeof colors;

function Slab({ x, y, scale = 1 }: { x: number; y: number; scale?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`} strokeLinejoin="round">
      <path d="M-112 0 0 56 112 0v16L0 72l-112-56Z" fill="#16141c" stroke="currentColor" />
      <path d="M0 56 112 0v16L0 72Z" fill="currentColor" opacity=".42" />
      <path d="M-112 0 0-56 112 0 0 56Z" fill="#09090c" stroke="currentColor" />
      <path d="M-112 0 0-56 112 0 0 56Z" fill="currentColor" opacity=".12" />
      <path d="M-98 14l10 5m5 2.5 5 2.5" stroke="white" strokeWidth="3" />
    </g>
  );
}

export default function SectionArt({ section }: { section: Section }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 400 300"
      className="section-art hidden w-full max-w-md self-center justify-self-end lg:block"
      style={{ color: colors[section] }}
      fill="none" strokeWidth="1.5"
    >
      <g stroke="currentColor" strokeWidth=".7" opacity=".24">
        {Array.from({ length: 9 }, (_, i) => (
          <path key={i} d={`M${20 + i * 22} ${164 - i * 11}l176 88 M${20 + i * 22} ${164 + i * 11}l176 -88`} />
        ))}
      </g>
      <path d="M28 110 200 24l172 86v88l-172 86-172-86Z" stroke="currentColor" opacity=".55" strokeDasharray="3 6" />
      <Slab x={200} y={184} />
      {section === "projects" && (
        <>
          <path d="M88 184V96m224 88V96M200 240V152" stroke="white" strokeDasharray="4 5" />
          <Slab x={200} y={140} />
          <Slab x={200} y={96} />
          <path d="m146 96 26-13m-26 13 26 13m82-13-26-13m26 13-26 13m-20-35-16 44" stroke="white" strokeWidth="5" />
        </>
      )}
      {section === "services" && (
        <>
          <path d="M135 154v38l65 32 65-32v-38m-65 70v-86" stroke="white" />
          {[135, 265].map(x => <Slab key={x} x={x} y={140} scale={0.5} />)}
          <Slab x={200} y={93} scale={0.62} />
          <path d="M177 96a11 11 0 0 1 8-17 16 16 0 0 1 31 4 10 10 0 0 1-1 20h-29q-6 0-9-7Z" fill="currentColor" stroke="white" />
        </>
      )}
      {section === "tools" && (
        <g transform="matrix(1 .38 0 1 102 34)" stroke="currentColor">
          <rect width="196" height="132" rx="6" fill="currentColor" />
          <rect x="-7" y="6" width="196" height="132" rx="6" fill="#0b0c09" />
          <path d="M-7 32h196" />
          {[7, 18, 29].map(x => <circle key={x} cx={x} cy="19" r="2.5" fill="currentColor" />)}
          <path d="m14 52 14 10-14 10m22 0h26" stroke="white" strokeWidth="4" />
          <path d="M14 112h38l12-18 18 9 16-40 15 30 16-12 17 12h23" strokeWidth="3" />
        </g>
      )}
      {section === "blog" && (
        <g transform="matrix(1 -.42 0 1 124 98)" stroke="currentColor">
          {[16, 8, 0].map(x => <rect key={x} x={x} y={x} width="138" height="140" fill="#100e0d" />)}
          <path d="M18 24h84" strokeWidth="10" />
          <path d="M18 49h100M18 62h82M18 75h92M18 88h64" stroke="white" strokeWidth="3" />
          <path d="m18 105 10 8-10 8m18-1h18" strokeWidth="3" />
        </g>
      )}
    </svg>
  );
}
