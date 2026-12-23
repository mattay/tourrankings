import { describe, expect, it } from "bun:test";
import ejs from "ejs";

const template = await Bun.file(
  "src/server/views/organisms/header.ejs",
).text();

describe("site header", () => {
  it("links the race year to its season page", () => {
    const html = ejs.render(template, { race: { year: 2026 } });
    const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map(
      (match) => match[1],
    );

    expect(hrefs).toEqual(["/", "/season/2026"]);
    expect(html).toContain('<a href="/season/2026">2026</a>');
  });

  it("omits the season link when the page has no race year", () => {
    const html = ejs.render(template, {});

    expect(html).not.toContain("/season/");
    expect(html.match(/href="/g)).toHaveLength(1);
  });

  it("omits the season link when the race has no year", () => {
    const html = ejs.render(template, { race: {} });

    expect(html).not.toContain("/season/");
  });
});
