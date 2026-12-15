import { describe, expect, it } from "vitest";
import { renderMarkdown } from "../test/mdRender";
import { splitFrontMatter } from "./mdCore";

const html = (text: string) => renderMarkdown(document, text)!;

describe("Markdown to DOM", () => {
  it("shows raw HTML as literal text, never as elements", () => {
    const page = html('<script>window.x=1</script>\n\nhi <img src=x onerror="window.y=1"> there <b>bold</b>\n\n<div onclick="x()">block</div>');
    expect(page.querySelector("script")).toBeNull();
    expect(page.querySelector("img")).toBeNull();
    expect(page.querySelector("b")).toBeNull();
    expect(page.querySelector("div[onclick]")).toBeNull();
    expect(page.textContent).toContain("<script>window.x=1</script>");
    expect(page.textContent).toContain('<img src=x onerror="window.y=1">');
  });

  it("drops a javascript: link and any link that is not http, https or mailto", () => {
    const page = html("[a](javascript:alert(1)) [b](data:text/html,x) [c](file:///etc/passwd) [d](https://ok.example/) [e](mailto:k@e.com) [f](/rel)");
    const links = [...page.querySelectorAll("a")];
    expect(links.map((a) => a.dataset.url)).toEqual(["https://ok.example/", "mailto:k@e.com"]);
    expect(page.querySelector("[href]")).toBeNull();
    expect(page.textContent).toContain("a b c d e f");
  });

  it("does not fetch a remote picture: a quiet placeholder with the alt text", () => {
    const page = html("![a cat](https://evil.example/cat.png) and ![](x.png)");
    expect(page.querySelector("img")).toBeNull();
    const ph = [...page.querySelectorAll(".picture")].map((e) => e.textContent);
    expect(ph).toEqual(["Picture: a cat", "Picture"]);
  });

  it("shows front matter as label and value rows, not a heading and a rule", () => {
    const page = html("---\ntitle: My note\ntags: [a, b]\nstatus:\n  - open\n  - hot\n---\n# Body");
    const rows = [...page.querySelectorAll(".front > div")].map((r) => [r.querySelector(".k")!.textContent, r.querySelector(".v")!.textContent]);
    expect(rows).toEqual([["title", "My note"], ["tags", "a, b"], ["status", "open, hot"]]);
    expect(page.querySelector("hr")).toBeNull();
    expect(page.querySelectorAll("h1, h2").length).toBe(1);
  });

  it("leaves a lone rule alone when the top block has no fields", () => {
    expect(splitFrontMatter("---\njust words\n---\nx").rows).toEqual([]);
  });

  it("draws [[Page|label]] and [[Page]] as the label, not clickable, and ![[x]] as a placeholder", () => {
    const page = html("see [[Some Page|the label]] and [[Other]] and ![[diagram.png]]");
    const wiki = [...page.querySelectorAll(".wikilink")];
    expect(wiki.map((e) => e.textContent)).toEqual(["the label", "Other"]);
    expect(page.querySelector("a")).toBeNull();
    expect(page.querySelector(".embed")?.textContent).toBe("Embedded: diagram.png");
  });

  it("draws a callout as a box with the title in bold and the body under it", () => {
    const page = html("> [!warning] Careful now\n> the body line\n\nafter");
    const box = page.querySelector(".callout") as HTMLElement;
    expect(box.dataset.callout).toBe("warning");
    expect(box.querySelector(".callout-title strong")?.textContent).toBe("Careful now");
    expect(box.textContent).toContain("the body line");
    expect(page.querySelector("blockquote")).toBeNull();
  });

  it("titles a callout with its kind when it has no title", () => {
    const page = html("> [!note]\n> body");
    expect(page.querySelector(".callout-title strong")?.textContent).toBe("Note");
  });

  it("keeps a table inside its own scroller", () => {
    const page = html("| a | b |\n|---|--:|\n| 1 | 2 |");
    expect(page.querySelector(".table-wrap > table")).not.toBeNull();
    expect(page.querySelectorAll("td").length).toBe(2);
    expect((page.querySelectorAll("td")[1] as HTMLElement).dataset.align).toBe("right");
  });

  it("draws task boxes that are not clickable", () => {
    const page = html("- [ ] open\n- [x] done");
    expect(page.querySelector("input")).toBeNull();
    expect([...page.querySelectorAll(".box")].map((b) => b.textContent)).toEqual(["☐", "☑"]);
  });

  it("draws ==marks==, footnotes and fenced code", () => {
    const page = html("a ==marked== b[^1]\n\n[^1]: the note\n\n```js\nconst x = 1 < 2;\n```");
    expect(page.querySelector("mark")?.textContent).toBe("marked");
    expect(page.querySelector(".footnotes")).not.toBeNull();
    expect(page.querySelector("pre code")?.textContent).toBe("const x = 1 < 2;\n");
  });

  it("gives headings ids, and in-page links jump to them", () => {
    const page = html("# Top Part\n\n## Top Part\n\n[go](#top-part)");
    expect([...page.querySelectorAll("h1,h2")].map((h) => h.id)).toEqual(["h-top-part", "h-top-part-1"]);
    expect((page.querySelector("a") as HTMLElement).dataset.jump).toBe("top-part");
  });

  it("never sets an attribute outside the allow-list", () => {
    const page = html('[x](https://a.example "t") ![i](a.png "t") <a href="javascript:1" onclick="x">raw</a>');
    const names = new Set<string>();
    for (const el of page.querySelectorAll("*")) for (const a of el.getAttributeNames()) names.add(a);
    expect([...names].filter((n) => !["class", "id", "role", "tabindex", "data-url", "data-jump", "data-align", "data-callout", "start"].includes(n))).toEqual([]);
  });

  it("holds up against deep nesting and a very long line of brackets", () => {
    const deep = html(">".repeat(3000) + " deep");
    expect(deep.textContent).toContain("deep");
    const wide = html("[".repeat(20_000));
    expect(wide.textContent?.length).toBe(20_000);
  });

  it("says an empty file is empty", () => {
    expect(html("").textContent).toBe("This file is empty.");
  });
});
