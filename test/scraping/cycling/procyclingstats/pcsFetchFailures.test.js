import { expect, test, describe, beforeAll, afterAll, afterEach } from "bun:test";
import { rmSync } from "fs";
import { join } from "path";
import { generateCacheKey } from "@scrappers/html/cache";
import { CONFIG } from "@scrappers/html/config";
import { HttpForbiddenError } from "@scrappers/html/fetch";
import {
  cleanUpStages,
  extractStageClassificationResultsFromHTML,
  scrapeRaceStageResults,
} from "src/scrappers/source/proCyclingStats/raceStageResults";
import { scrapeRaces } from "src/scrappers/source/proCyclingStats/races";

const CACHE_DIR = process.env.HTML_CACHE_DIR || "./data/html";

describe("PCS fetch and parse failures", () => {
  const originalFetch = globalThis.fetch;
  const originalWait = CONFIG.wait;
  const cacheFiles = [];
  let fetchCalls;

  beforeAll(() => {
    CONFIG.wait = 0;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    fetchCalls = [];
  });

  afterAll(() => {
    CONFIG.wait = originalWait;
    for (const filePath of cacheFiles) {
      rmSync(filePath, { force: true });
    }
  });

  /** Installs a deterministic fetch stub for one test case. */
  const mockFetch = (response) => {
    fetchCalls = [];
    globalThis.fetch = async (url) => {
      fetchCalls.push(url);
      return response;
    };
  };

  const htmlResponse = (html) =>
    new Response(html, {
      status: 200,
      headers: { "content-type": "text/html" },
    });

  const forbiddenResponse = () =>
    new Response("", {
      status: 403,
      headers: { "content-type": "text/html" },
    });

  /** Builds stage details with a cache key unique to a test case. */
  const makeStageDetails = (suffix) => {
    const race = `failure-${suffix}-${Date.now()}`;
    return {
      stageUID: `${race}:2026:1`,
      raceUID: race,
      year: 2026,
      date: "2026-01-01",
      stage: 1,
      stageType: "",
    };
  };

  /** Tracks the cache file a scraper would write for a given pattern. */
  const trackCache = (cachePattern) => {
    cacheFiles.push(join(CACHE_DIR, `${generateCacheKey(cachePattern)}.html`));
  };
  /** Minimal stage-page markup with tabs and result containers but no rows. */
  const pendingStageHtml = () =>
    `<html><body><div class="page-content"><ul class="resultTabs"><li><a>GC</a></li></ul></div><div id="resultsCont"><div class="resTab"><div class="general"></div></div></div></body></html>`;

  test("missing results table on a recognised stage page is pending", async () => {
    const details = makeStageDetails("missing-table");
    trackCache(`${details.raceUID}-2026-stage-1`);
    mockFetch(htmlResponse(pendingStageHtml()));

    let failure;
    try {
      await scrapeRaceStageResults(details.raceUID, details);
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(Error);
    expect(failure.message).toMatch(/No results table found/i);
    expect(failure.message).not.toMatch(/sort/i);
    expect(failure.code).toBe("PENDING_RESULTS");
  });

  test("page without stage structure is a parsing failure, not pending", () => {
    const details = makeStageDetails("no-stage-structure");

    let failure;
    try {
      extractStageClassificationResultsFromHTML(
        "<html><body>No results yet</body></html>",
        details,
      );
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(Error);
    expect(failure.message).toMatch(/Unrecognised stage page/i);
    expect(failure.code).toBeUndefined();
  });

  test("today tab without rows reports a missing table instead of a TypeError", () => {
    const tables = {
      gc: { general: [{ rnk: "1", time: "0:01" }] },
      youth: { today: {} },
    };

    expect(() => cleanUpStages(tables, makeStageDetails("today-tab"))).toThrow(
      /Missing or invalid youth today results table/,
    );
  });

  test("schema mismatch is a parsing failure, not pending", () => {
    const details = makeStageDetails("schema-mismatch");
    const html = `<html><body><div class="page-content"><ul class="resultTabs"><li><a>GC</a></li></ul></div><div id="resultsCont"><div class="resTab"><div class="general"><table><thead><th data-code="unexpected">X</th></thead><tbody><tr><td>1</td></tr></tbody></table></div></div></div></body></html>`;

    let failure;
    try {
      extractStageClassificationResultsFromHTML(html, details);
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(Error);
    expect(failure.message).toMatch(/Schema mismatch/i);
    expect(failure.code).toBeUndefined();
  });

  test("distinguishes pending results from malformed tables", () => {
    const details = makeStageDetails("pending-vs-malformed");

    let pendingFailure;
    try {
      extractStageClassificationResultsFromHTML(pendingStageHtml(), details);
    } catch (error) {
      pendingFailure = error;
    }

    expect(pendingFailure).toBeInstanceOf(Error);
    expect(pendingFailure.code).toBe("PENDING_RESULTS");
    expect(pendingFailure.message).toMatch(/No results table found/i);

    let malformedFailure;
    try {
      cleanUpStages(
        {
          gc: { general: [{ rnk: "1", time: "0:01" }] },
          youth: { today: {} },
        },
        details,
      );
    } catch (error) {
      malformedFailure = error;
    }

    expect(malformedFailure).toBeInstanceOf(Error);
    expect(malformedFailure.message).toMatch(
      /Missing or invalid youth today results table/,
    );
    expect(malformedFailure.code).toBeUndefined();
  });

  test("HTTP 403 rejects with a distinct, visible failure", async () => {
    const details = makeStageDetails("forbidden-stage");
    trackCache(`${details.raceUID}-2026-stage-1`);
    mockFetch(forbiddenResponse());

    let failure;
    try {
      await scrapeRaceStageResults(details.raceUID, details);
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(HttpForbiddenError);
    expect(failure.status).toBe(403);
    expect(failure.code).toBeUndefined();
  });

  test("race calendar HTTP 403 rejects instead of returning null", async () => {
    const cachePattern = `forbidden-races-${Date.now()}`;
    trackCache(cachePattern);
    mockFetch(forbiddenResponse());

    let failure;
    try {
      await scrapeRaces(
        "https://www.procyclingstats.com/races.php",
        cachePattern,
        2026,
      );
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(HttpForbiddenError);
    expect(failure.message).toMatch(/403/i);
  });

  test("race calendar without a table rejects with a clear diagnostic", async () => {
    const cachePattern = `missing-races-${Date.now()}`;
    trackCache(cachePattern);
    mockFetch(htmlResponse("<html><body>No calendar</body></html>"));

    await expect(
      scrapeRaces(
        "https://www.procyclingstats.com/races.php",
        cachePattern,
        2026,
      ),
    ).rejects.toThrow(/No races table found/i);
  });
});
