/**
 * An uneven mosaic of 3 to 7 tiles with no holes: the lead tile is large, the others fill the rest, and
 * the block has shared outer corners. A tile is a picture, a picture with text, or a text on a tinted
 * ground. A plain function and CSS, so a built page needs no script.
 */
import { useId, type ElementType, type ReactNode } from "react";
import "./picture-mosaic.css";

export interface MosaicTile {
  /** The lead tile is large and comes first. Default: the first tile. */
  lead?: boolean;
  title?: string;
  body?: string;
  image?: string;
  /** Default "": say what the picture shows when it carries meaning. */
  imageAlt?: string;
  imageWidth?: number;
  imageHeight?: number;
  /** The site's own picture, drawn instead of `image`. */
  picture?: ReactNode;
  /** CSS object-position of the picture. */
  focus?: string;
  /** The ground of a text tile. Default `soft`. */
  tint?: "soft" | "accent" | "ink";
  /** Makes the whole tile a link, named by its title (needs a title). */
  to?: string;
}

export interface PictureMosaicProps {
  /** 3 to 7 tiles. Further tiles are not drawn. */
  tiles: MosaicTile[];
  heading?: string;
  intro?: string;
  /** The heading's level; tile titles are one below it. Without a heading the tile titles take this level. Default 2. */
  headingLevel?: 2 | 3 | 4;
  /** Where the lead tile stands on a wide screen. Default `start`. */
  leadSide?: "start" | "end";
  /** The lead picture loads at once. Set it when this is the first scene on the page. */
  priority?: boolean;
  align?: "center" | "start";
  linkComponent?: ElementType;
}

export function PictureMosaic({
  tiles,
  heading,
  intro,
  headingLevel = 2,
  leadSide = "start",
  priority = false,
  align = "start",
  linkComponent = "a",
}: PictureMosaicProps) {
  const id = `gw-mosaic-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const Heading = `h${headingLevel}` as ElementType;
  const TileTitle = `h${headingLevel + (heading ? 1 : 0)}` as ElementType;
  const Link = linkComponent as ElementType<Record<string, unknown>>;
  // The lead moves to the front, so that reading order and drawn order agree.
  const at = Math.max(0, tiles.findIndex((t) => t.lead));
  const ordered = (tiles[at] ? [tiles[at]!, ...tiles.filter((_, i) => i !== at)] : []).slice(0, 7);

  return (
    <section
      className={`gw-mosaic${align === "center" ? " gw-mosaic-center" : ""}${leadSide === "end" ? " gw-mosaic-lead-end" : ""}`}
      aria-labelledby={heading ? id : undefined}
    >
      {heading || intro ? (
        <div className="gw-mosaic-head">
          {heading ? (
            <Heading className="gw-mosaic-heading" id={id}>
              {heading}
            </Heading>
          ) : null}
          {intro ? <p className="gw-mosaic-intro">{intro}</p> : null}
        </div>
      ) : null}
      <div className="gw-mosaic-frame">
        <ul className="gw-mosaic-grid" data-count={ordered.length}>
          {ordered.map((tile, i) => {
            const hasPicture = Boolean(tile.picture || tile.image);
            const words = Boolean(tile.title || tile.body);
            const eager = priority && i === 0;
            const kind = hasPicture ? (words ? "gw-mosaic-both" : "gw-mosaic-picture") : `gw-mosaic-words gw-mosaic-${tile.tint ?? "soft"}`;
            return (
              <li key={i} className={`gw-mosaic-tile ${kind}${i === 0 ? " gw-mosaic-lead" : ""}`}>
                {hasPicture ? (
                  <div className="gw-mosaic-media">
                    {tile.picture ?? (
                      <img
                        src={tile.image}
                        alt={tile.imageAlt ?? ""}
                        width={tile.imageWidth}
                        height={tile.imageHeight}
                        loading={eager ? "eager" : "lazy"}
                        fetchPriority={eager ? "high" : undefined}
                        decoding="async"
                        style={tile.focus ? { objectPosition: tile.focus } : undefined}
                      />
                    )}
                  </div>
                ) : null}
                {words ? (
                  <div className="gw-mosaic-text">
                    {tile.title ? (
                      <TileTitle className="gw-mosaic-title">
                        {tile.to ? (
                          <Link {...(linkComponent === "a" ? { href: tile.to } : { to: tile.to })} className="gw-mosaic-link">
                            {tile.title}
                          </Link>
                        ) : (
                          tile.title
                        )}
                      </TileTitle>
                    ) : null}
                    {tile.body ? <p className="gw-mosaic-body">{tile.body}</p> : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
