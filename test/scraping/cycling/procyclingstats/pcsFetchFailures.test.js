import { expect, test, describe, beforeAll, afterAll, afterEach } from "bun:test";
import { rmSync } from "fs";
import { join } from "path";
import { generateCacheKey } from "@scrappers/html/cache";
import { CONFIG } from "@scrappers/html/config";
import { HttpForbiddenError } from "@scrappers/html/fetch";
import { cleanUpStages, scrapeRaceStageResults } from "src/scrappers/source/proCyclingStats/raceStageResults";
import { scrapeRaces } from "src/scrappers/source/proCyclingStats/races";

const CACHE_DIR = process.env.HTML_CACHE_DIR || "./data/html";

describe("PCS fetch and parse failures", () => {
  const originalFetch = globalThis.fetch;
  const originalError = console.error;
  const originalWait = CONFIG.wait;
  const cacheFiles = [];
  let logged, fetchCalls;

  beforeAll(() => {
    CONFIG.wait = 0;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    console.error = originalError;
    fetchCalls = [];
  });

  afterAll(() => {
    CONFIG.wait = originalWait;
    for (const filePath of cacheFiles) {
      rmSync(filePath, { force: true });
    }
  });

  /** Captures error logs and installs a deterministic fetch stub. */
  const mockFetch = (response) => {
    logged = [];
    fetchCalls = [];
    console.error = (...args) => logged.push(args.join(" "));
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

  test("missing results table rejects with a clear diagnostic", async () => {
    const details = makeStageDetails("missing-table");
    trackCache(`${details.raceUID}-2026-stage-1`);
    mockFetch(htmlResponse("<html><body>No results yet</body></html>"));

    let failure;
    try {
      await scrapeRaceStageResults(details.raceUID, details);
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(Error);
    expect(failure.message).toMatch(/No results table found/i);
    expect(failure.message).not.toMatch(/sort/i);
    expect(logged.join("\n")).toMatch(/No results table found/i);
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
    expect(failure.message).toMatch(/403/i);
    expect(logged.join("\n")).toMatch(/HTTP 403/i);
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
    expect(logged.join("\n")).toMatch(/HTTP 403/i);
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
