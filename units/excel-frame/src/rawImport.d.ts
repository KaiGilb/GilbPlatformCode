// Lets excel.arrows.test.ts read excel.ts as text through the bundler (`import source from "./excel.ts?raw"`).
declare module "*?raw" {
  const text: string;
  export default text;
}
