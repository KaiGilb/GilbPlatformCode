// The built-in flags, inline SVG: flag emoji draw as two letters on Windows. Decorative (hidden from screen
// readers); the language's name is always written next to them.
import type { ReactNode } from "react";
import type { flagKeys } from "./types";

const FLAGS: Record<(typeof flagKeys)[number], [box: string, stretch: boolean, body: ReactNode]> = {
  no: ["0 0 16 12", false, (
    <>
      <rect width="16" height="12" fill="#BA0C2F" />
      <rect x="4" width="3" height="12" fill="#fff" />
      <rect y="4" width="16" height="3" fill="#fff" />
      <rect x="4.75" width="1.5" height="12" fill="#00205B" />
      <rect y="4.75" width="16" height="1.5" fill="#00205B" />
    </>
  )],
  us: ["0 0 19 10", true, (
    <>
      <rect width="19" height="10" fill="#fff" />
      <g fill="#B22234">
      <rect y="0" width="19" height="0.77" />
      <rect y="1.54" width="19" height="0.77" />
      <rect y="3.08" width="19" height="0.77" />
      <rect y="4.62" width="19" height="0.77" />
      <rect y="6.15" width="19" height="0.77" />
      <rect y="7.69" width="19" height="0.77" />
      <rect y="9.23" width="19" height="0.77" />
      </g>
      <rect width="7.6" height="5.38" fill="#3C3B6E" />
      <g fill="#fff">
      <circle cx="1.9" cy="1.08" r="0.28" /><circle cx="3.8" cy="1.08" r="0.28" /><circle cx="5.7" cy="1.08" r="0.28" />
      <circle cx="1.9" cy="2.69" r="0.28" /><circle cx="3.8" cy="2.69" r="0.28" /><circle cx="5.7" cy="2.69" r="0.28" />
      <circle cx="1.9" cy="4.3" r="0.28" /><circle cx="3.8" cy="4.3" r="0.28" /><circle cx="5.7" cy="4.3" r="0.28" />
      </g>
    </>
  )],
  gb: ["0 0 60 30", true, (
    <>
      <rect width="60" height="30" fill="#012169" />
      <path d="M0 0 60 30M60 0 0 30" stroke="#fff" strokeWidth="6" />
      <path d="M0 0 60 30M60 0 0 30" stroke="#C8102E" strokeWidth="2" />
      <path d="M30 0v30M0 15h60" stroke="#fff" strokeWidth="10" />
      <path d="M30 0v30M0 15h60" stroke="#C8102E" strokeWidth="6" />
    </>
  )],
  de: ["0 0 5 3", true, (
    <>
      <rect width="5" height="3" fill="#FFCE00" />
      <rect width="5" height="2" fill="#DD0000" />
      <rect width="5" height="1" fill="#000" />
    </>
  )],
  fr: ["0 0 3 2", true, (
    <>
      <rect width="3" height="2" fill="#ED2939" />
      <rect width="2" height="2" fill="#fff" />
      <rect width="1" height="2" fill="#002395" />
    </>
  )],
  es: ["0 0 3 2", true, (
    <>
      <rect width="3" height="2" fill="#AA151B" />
      <rect y="0.5" width="3" height="1" fill="#F1BF00" />
    </>
  )],
};

export function Flag({ flag }: { flag?: string }) {
  if (!flag) return null;
  const drawing = FLAGS[flag as keyof typeof FLAGS];
  // The badge's letters are drawn by CSS, so they are not text a screen reader or a search engine reads.
  if (!drawing) return <span className="gw-lang-flag gw-lang-badge" aria-hidden="true" data-badge={flag.slice(0, 2).toUpperCase()} />;
  const [box, stretch, body] = drawing;
  return (
    <svg className="gw-lang-flag" viewBox={box} width="22" height="16" preserveAspectRatio={stretch ? "none" : undefined} aria-hidden="true" focusable="false">
      {body}
    </svg>
  );
}
