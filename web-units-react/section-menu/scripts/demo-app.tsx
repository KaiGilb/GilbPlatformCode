// The same menu in a React web app: the server's HTML hydrated in the browser.
import { hydrateRoot } from "react-dom/client";
import { SectionMenu } from "../src/index";
import { MENU } from "./demo";

hydrateRoot(document.querySelector("header")!, <SectionMenu menu={MENU} currentPath="/blog/" />, {
  onRecoverableError: (e) => console.error("hydration", e),
});
