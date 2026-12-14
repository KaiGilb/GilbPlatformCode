// Lets frameHtml.ts read the frame scripts as text through the bundler (`import src from "./x.js?raw"`).
declare module "*?raw" {
  const text: string;
  export default text;
}
