// The small page check-browser.mjs builds: every kind of entry the menu has, on three pages.
import { renderToString, renderToStaticMarkup } from "react-dom/server";
import { SectionMenu, type WebMenu } from "../src/index";

export const MENU: WebMenu = {
  sections: [
    { id: "home", label: "Home", to: "/" },
    { id: "about", label: "About", description: "Who we are.", to: "/about/" },
    {
      id: "services", label: "Services", description: "What we do.", to: "/services/", also: ["shop", "planned"],
      links: [
        { id: "services.web", label: "Websites", description: "Fast sites.", to: "/services/websites/" },
        { id: "services.soon", label: "Training", coming: true },
        { id: "services.apps", label: "Apps", to: "/services/apps/" },
      ],
    },
    { id: "blog", label: "Blog", to: "/blog/", links: [{ id: "blog.tags", label: "Tags", to: "/blog/tag/" }], also: ["shop"] },
    { id: "more", label: "More", links: [{ id: "more.a", label: "A page", to: "/more/a/" }] },
  ],
  places: [
    { id: "shop", label: "Shop", description: "Elsewhere.", href: "https://example.test/shop", newTab: true },
    { id: "planned", label: "Planned", href: "https://example.test/planned", coming: true },
  ],
  cta: { label: "Contact us", to: "/contact/" },
};

export const builtHtml = (path: string) => renderToStaticMarkup(<SectionMenu menu={MENU} currentPath={path} />);
export const appHtml = (path: string) => renderToString(<SectionMenu menu={MENU} currentPath={path} />);
