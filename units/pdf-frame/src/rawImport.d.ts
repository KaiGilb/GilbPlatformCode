// Lets pdf.ts import PDF.js's CSS as text through the bundler (`import viewerCss from "pdfjs-dist/web/pdf_viewer.css?raw"`).
declare module "*?raw" {
  const text: string;
  export default text;
}
