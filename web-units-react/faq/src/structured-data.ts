/**
 * The questions as FAQPage structured data (schema.org), for the site to put in its page's head. A pure
 * function; the part itself draws none, so a page with two lists still has one block.
 */
import type { FaqGroup, FaqItem } from "./types";

export function faqPageData(entries: ReadonlyArray<FaqItem | FaqGroup>) {
  const items = entries.flatMap((e) => ("items" in e ? e.items : [e]));
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map(({ q, a }) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
  };
}
