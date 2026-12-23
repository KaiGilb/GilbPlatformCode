/** Every word the lightbox shows or speaks. */
export interface LightboxWords {
  /** Said after the alt text on a picture that opens. */
  open: string;
  /** The dialog's name when a picture has no alt text. */
  dialog: string;
  close: string;
  previous: string;
  next: string;
  zoomIn: string;
  zoomOut: string;
  zoomReset: string;
  /** `{n}` and `{total}` are replaced. */
  count: string;
  loading: string;
  loadFailed: string;
}
