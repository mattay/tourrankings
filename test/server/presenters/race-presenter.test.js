import { describe, expect, it } from "bun:test";
import ejs from "ejs";
import { racePagePresenter } from "@server/presenters/race-presenter";

/**
 * @param {Object} [overrides]
 * @returns {import("@server/controllers/raceController").RaceContent}
 */
function makeContent(overrides = {}) {
  return {
    race: {
      raceName: "Tour de France",
      raceUID: "tour-de-france:2026",
      year: 2026,
    },
    stages: [undefined, { stage: 1 }, { stage: 2 }],
    stagesCompleted: 1,
    teams: {},
    riders: {},
    results: [],
    classifications: {
      general: [],
      points: [],
      mountains: [],
      youth: [],
      team: {},
    },
    ...overrides,
  };
}

describe("racePagePresenter breadcrumbs", () => {
  it("builds season, race, stage, and classification levels", () => {
    const result = racePagePresenter(
      makeContent(),
      2,
      "general",
      "tour-de-france",
    );

    expect(result.breadcrumbs).toEqual([
      { label: "2026", href: "/season/2026" },
      {
        label: "Tour de France",
        href: "/race/tour-de-france/2026",
      },
      {
        label: "Stage 2",
        href: "/race/tour-de-france/2026/2",
      },
      {
        label: "General",
        href: "/race/tour-de-france/2026/2/general",
      },
    ]);
  });

  it("omits the classification level when no tab was selected", () => {
    const result = racePagePresenter(
      makeContent(),
      2,
      null,
      "tour-de-france",
    );

    expect(result.breadcrumbs.map((crumb) => crumb.label)).toEqual([
      "2026",
      "Tour de France",
      "Stage 2",
    ]);
  });

  it("labels stage zero as the prologue", () => {
    const content = makeContent({
      stages: [{ stage: 0 }],
      stagesCompleted: 0,
    });

    const result = racePagePresenter(content, 0, null, "tour-de-france");

    expect(result.breadcrumbs.at(-1)).toEqual({
      label: "Prologue",
      href: "/race/tour-de-france/2026/0",
    });
  });

  it("returns no breadcrumbs without race content", () => {
    const result = racePagePresenter(
      makeContent({ race: null }),
      2,
      "general",
      "tour-de-france",
    );

    expect(result.breadcrumbs).toEqual([]);
  });

  it("returns no breadcrumbs without a race URL identifier", () => {
    const result = racePagePresenter(makeContent(), 2, "general", null);

    expect(result.breadcrumbs).toEqual([]);
  });
});

const template = await Bun.file(
  "src/server/views/organisms/header.ejs",
).text();

describe("race page header breadcrumbs", () => {
  it("renders distinct links and a current crumb", () => {
    const breadcrumbs = [
      { label: "2026", href: "/season/2026" },
      { label: "Tour de France", href: "/race/tour-de-france/2026" },
      { label: "Stage 2", href: "/race/tour-de-france/2026/2" },
      {
        label: "General",
        href: "/race/tour-de-france/2026/2/general",
      },
    ];

    const html = ejs.render(template, { breadcrumbs });
    const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map(
      (match) => match[1],
    );

    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(html).toContain('<a href="/season/2026">2026</a>');
    expect(html).toContain(
      '<a href="/race/tour-de-france/2026">Tour de France</a>',
    );
    expect(html).toContain(
      '<a href="/race/tour-de-france/2026/2">Stage 2</a>',
    );
    expect(html).toContain('<span aria-current="page">General</span>');
  });

  it("renders no breadcrumb navigation without page data", () => {
    const html = ejs.render(template, {});

    expect(html).not.toContain("breadcrumbs");
    expect(html).not.toContain("aria-current");
  });
});
