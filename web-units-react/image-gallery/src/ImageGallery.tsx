/**
 * A set of pictures: a grid of equal tiles, one large with the rest around it, or columns of pictures at
 * their own heights. Each is loaded lazily. A plain function, so a built page needs no script.
 */
import type { GalleryImage } from "./types";
import "./image-gallery.css";

export interface ImageGalleryProps {
  heading?: string;
  images: GalleryImage[];
  /** The heading's level. Default 2. */
  headingLevel?: 2 | 3;
  /** `grid`: equal tiles. `featured`: the first large. `masonry`: columns, each picture at its own height. Default `grid`. */
  layout?: "grid" | "featured" | "masonry";
}

export function ImageGallery({ heading, images, headingLevel = 2, layout = "grid" }: ImageGalleryProps) {
  const Heading = `h${headingLevel}` as "h2" | "h3";
  return (
    <section className={layout === "grid" ? "gw-gallery" : `gw-gallery gw-gallery-${layout}`}>
      {heading ? <Heading className="gw-gallery-heading">{heading}</Heading> : null}
      <div className="gw-gallery-grid">
        {images.map((img, i) => (
          <figure key={i} className="gw-gallery-item">
            {img.picture ? (
              <div className="gw-gallery-picture">{img.picture}</div>
            ) : (
              <img className="gw-gallery-image" src={img.src} alt={img.alt} width={img.width} height={img.height} loading="lazy" />
            )}
            {img.caption ? <figcaption className="gw-gallery-caption">{img.caption}</figcaption> : null}
          </figure>
        ))}
      </div>
    </section>
  );
}
