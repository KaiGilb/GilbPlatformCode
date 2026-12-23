/**
 * The site's footer: the brand and an optional tagline, link lists, contact details and social links, and a
 * bottom line with the copyright and legal links. Words come from props. A plain function, so a built page
 * needs no script.
 */
import type { ElementType, ReactNode } from "react";
import type { FooterColumn, FooterContact, FooterEndLink, FooterLink } from "./types";
import "./site-footer.css";

export interface SiteFooterProps {
  /** The brand name. Also the copyright name when `copyrightName` is left out. */
  brandName: string;
  /** The line under the brand. Empty draws no paragraph. */
  tagline?: string;
  /** Footer links in one list. Empty draws none. */
  links?: FooterLink[];
  /** The accessible name of that list. */
  navLabel?: string;
  /** The name in the copyright line. Defaults to `brandName`. */
  copyrightName?: string;
  /** The year in the copyright line. Defaults to the year the page was built. */
  year?: number;
  /** A link on the right of the copyright line. Null draws none. Always a plain anchor. */
  endLink?: FooterEndLink | null;
  /** The host's route link, given `to`. A plain `<a href>` when this is `"a"`. */
  linkComponent?: ElementType;
  /** The inner width, a CSS length. */
  maxWidth?: string;
  /** Drawn instead of the brand-name paragraph. */
  brand?: ReactNode;
  /** Several link lists, each under a heading. */
  columns?: FooterColumn[];
  contact?: FooterContact;
  /** The heading over the contact details. Default "Contact". */
  contactHeading?: string;
  /** Plain links to other places, each with its words. */
  social?: FooterLink[];
  /** The heading over the social links. Default "Follow". */
  socialHeading?: string;
  /** Links in the bottom line, for example privacy and terms. */
  legal?: FooterLink[];
  /** The accessible name of the legal links. Default "Legal". */
  legalLabel?: string;
  /** The level of the column headings. Default 2. */
  headingLevel?: 2 | 3;
}

// Read once when the module loads, never while drawing.
const BUILD_YEAR = new Date().getFullYear();

export function SiteFooter({
  brandName, tagline = "", links = [], navLabel = "Footer", copyrightName, year, endLink = null,
  linkComponent = "a", maxWidth = "1400px", brand, columns = [], contact, contactHeading = "Contact",
  social = [], socialHeading = "Follow", legal = [], legalLabel = "Legal", headingLevel = 2,
}: SiteFooterProps) {
  const Link = linkComponent as ElementType<Record<string, unknown>>;
  const Heading = `h${headingLevel}` as "h2" | "h3";
  // External links, and the plain-anchor default, take `href`. A route component takes `to`.
  const link = (l: FooterLink) =>
    l.external === true || linkComponent === "a" ? (
      <a className="gw-footer-link" href={l.href} rel={l.external ? "noopener" : undefined}>{l.label}</a>
    ) : (
      <Link className="gw-footer-link" to={l.href}>{l.label}</Link>
    );
  const list = (items: FooterLink[]) => <ul>{items.map((l, i) => <li key={i}>{link(l)}</li>)}</ul>;

  const hasContact = Boolean(contact && (contact.address?.length || contact.phone || contact.email));
  const rich = columns.length > 0 || hasContact || social.length > 0;

  return (
    <footer data-site-footer="" className={rich ? "gw-footer gw-footer-rich" : "gw-footer"} style={{ "--gw-footer-max": maxWidth } as React.CSSProperties}>
      <div className="gw-footer-top">
        <div className="gw-footer-brand">
          {brand ?? <p className="gw-footer-name">{brandName}</p>}
          {tagline ? <p className="gw-footer-tagline">{tagline}</p> : null}
        </div>
        {links.length ? <nav className="gw-footer-nav" aria-label={navLabel}>{list(links)}</nav> : null}
        {rich ? (
          <div className="gw-footer-columns">
            {columns.map((column, i) => (
              <nav key={i} className="gw-footer-column" aria-label={column.heading}>
                <Heading className="gw-footer-heading">{column.heading}</Heading>
                {list(column.links)}
              </nav>
            ))}
            {hasContact ? (
              <div className="gw-footer-column">
                <Heading className="gw-footer-heading">{contactHeading}</Heading>
                <address className="gw-footer-address">
                  {contact!.address?.map((line, i) => <span key={i} className="gw-footer-line">{line}</span>)}
                  {contact!.phone ? <a className="gw-footer-link" href={`tel:${contact!.phone.replace(/[^+\d]/g, "")}`}>{contact!.phone}</a> : null}
                  {contact!.email ? <a className="gw-footer-link" href={`mailto:${contact!.email}`}>{contact!.email}</a> : null}
                </address>
              </div>
            ) : null}
            {social.length ? (
              <div className="gw-footer-column">
                <Heading className="gw-footer-heading">{socialHeading}</Heading>
                <ul>
                  {social.map((s, i) => (
                    <li key={i}><a className="gw-footer-link" href={s.href} rel="noopener">{s.label}</a></li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="gw-footer-bottom">
        <div className="gw-footer-bottom-inner">
          {/* The year can differ between the build and a later browser drawing; the built words stay. */}
          <p className="gw-footer-copy" suppressHydrationWarning>{`© ${year ?? BUILD_YEAR} ${copyrightName ?? brandName}.`}</p>
          {legal.length ? <nav className="gw-footer-legal" aria-label={legalLabel}>{list(legal)}</nav> : null}
          {endLink ? <a className="gw-footer-end" href={endLink.href}>{endLink.label}</a> : null}
        </div>
      </div>
    </footer>
  );
}
