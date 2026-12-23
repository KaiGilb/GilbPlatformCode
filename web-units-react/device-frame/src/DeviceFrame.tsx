/**
 * A frame around a REAL screenshot: a browser window or a phone. The whole frame is a link when `url` is
 * given. A plain function, so a built page needs no script.
 */
import type { ReactNode } from "react";
import type { DeviceKind, PhoneChrome } from "./types";
import "./device-frame.css";

export interface DeviceFrameProps {
  /** The capture's address. */
  image?: string;
  /** What the capture shows, in words. */
  alt?: string;
  /** The site's own picture, drawn instead of `image` and `alt`. */
  picture?: ReactNode;
  /** The address pill's text in the browser frame. */
  domain?: string;
  /** A smaller copy of `image` for screens under 640 px. Browser frame only. */
  imagePhone?: string;
  /** When set, the whole frame is a link that opens in a new tab. */
  url?: string;
  /** Load the picture at once (the first one on the page). Everything else loads lazily. */
  eager?: boolean;
  device?: DeviceKind;
  chrome?: PhoneChrome;
  /** The browser capture's own width and height in pixels, so the frame holds its size before it loads. */
  imageWidth?: number;
  imageHeight?: number;
  /** The phone capture's own width and height (default 780 by 1688). */
  phoneWidth?: number;
  phoneHeight?: number;
}

export function DeviceFrame({
  image, alt = "", picture, domain = "", imagePhone = "", url = "", eager = false, device = "browser",
  chrome = "island", imageWidth, imageHeight, phoneWidth = 780, phoneHeight = 1688,
}: DeviceFrameProps) {
  const phone = device === "iphone";
  const island = phone && chrome !== "bezel";
  const loading = eager ? "eager" : "lazy";
  const Frame = url ? "a" : "div";
  const classes = ["gw-device", phone ? "gw-device-phone" : "gw-device-browser", url && "gw-device-link"].filter(Boolean).join(" ");
  return (
    <Frame {...(url ? { href: url, target: "_blank", rel: "noopener" } : {})} className={classes}>
      {phone ? (
        <span className="gw-device-body">
          <span className="gw-device-screen">
            {island ? (
              <span className="gw-device-statusbar" aria-hidden="true">
                <span className="gw-device-island" />
              </span>
            ) : null}
            {picture ? (
              <span className={island ? "gw-device-own gw-device-has-island" : "gw-device-own"}>{picture}</span>
            ) : (
              <img src={image} alt={alt} width={phoneWidth} height={phoneHeight} loading={loading} decoding="async"
                className={island ? "gw-device-phone-img gw-device-has-island" : "gw-device-phone-img"} />
            )}
          </span>
        </span>
      ) : (
        <>
          <div className="gw-device-bar" aria-hidden="true">
            <span className="gw-device-dot" /><span className="gw-device-dot" /><span className="gw-device-dot" />
            {domain ? <span className="gw-device-domain">{domain}</span> : null}
          </div>
          {picture ? (
            <div className="gw-device-picture">{picture}</div>
          ) : (
            <picture className="gw-device-picture">
              {imagePhone ? <source media="(max-width: 639px)" srcSet={imagePhone} /> : null}
              <img src={image} alt={alt} width={imageWidth} height={imageHeight} loading={loading} decoding="async" className="gw-device-img" />
            </picture>
          )}
        </>
      )}
    </Frame>
  );
}
