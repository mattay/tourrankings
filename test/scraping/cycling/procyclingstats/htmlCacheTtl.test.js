import { expect, test, describe, beforeAll, afterAll, afterEach } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { fetchHtmlWithCache } from "@scrappers/html/fetch";
import { generateCacheKey } from "@scrappers/html/cache";
import { CONFIG } from "@scrappers/html/config";
import {
  scrapeRaceStageResults,
  resolveRaceEndDate,
} from "src/scrappers/source/proCyclingStats/raceStageResults";
import { scrapeRaces } from "src/scrappers/source/proCyclingStats/races";

const CACHE_DIR = process.env.HTML_CACHE_DIR || "./data/html";
const STAGE_HTML_PATH =
  "test/scraping/cycling/procyclingstats/html/race-stages-2026/raceStageResults-2026-tour-down-under-0.html";
const RACES_HTML_PATH =
  "test/scraping/cycling/procyclingstats/html/races-2025-2.UWT.html";

const stripCacheComment = (html) => html.replace(/<!-- cache:\d+ -->\n?/, "");

describe("HTML cache TTL", () => {
  const originalFetch = globalThis.fetch;
  const originalWait = CONFIG.wait;
  const seededFiles = [];
  let stageHtml, racesHtml, fetchCalls;

  beforeAll(async () => {
    CONFIG.wait = 0;
    stageHtml = stripCacheComment(await Bun.file(STAGE_HTML_PATH).text());
    racesHtml = stripCacheComment(await Bun.file(RACES_HTML_PATH).text());
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    fetchCalls = [];
  });

  afterAll(() => {
    CONFIG.wait = originalWait;
    for (const filePath of seededFiles) {
      rmSync(filePath, { force: true });
    }
  });

  /** Seeds a cache file with a known age and records it for cleanup. */
  const seedCache = (cachePattern, html, ageMs) => {
    const filePath = join(CACHE_DIR, `${generateCacheKey(cachePattern)}.html`);
    mkdirSync(CACHE_DIR, { recursive: true });
    writeFileSync(
      filePath,
      `<!-- cache:${Date.now() - ageMs} -->\n${html}`,
      "utf-8",
    );
    seededFiles.push(filePath);
    return filePath;
  };

  /** Replaces network fetch with a deterministic HTML response. */
  const mockFetch = (html) => {
    fetchCalls = [];
    globalThis.fetch = async (url) => {
      fetchCalls.push(url);
      return new Response(html, {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    };
  };

  test("reuses a cached page within its TTL without fetching", async () => {
    const cachePattern = `ttl-fresh-${Date.now()}`;
    const url = "https://www.procyclingstats.com/test/fresh";
    seedCache(cachePattern, stageHtml, 60 * 1000);
    mockFetch("<html>unexpected network response</html>");

    const result = await fetchHtmlWithCache(url, {
      cachePattern,
      ttl: 30 * 60 * 1000,
    });

    expect(result.fromCache).toBe(true);
    expect(result.html).toBe(stageHtml);
    expect(fetchCalls).toEqual([]);
  });

  test("refetches a cached page older than its TTL", async () => {
    const cachePattern = `ttl-expired-${Date.now()}`;
    const url = "https://www.procyclingstats.com/test/expired";
    const filePath = seedCache(cachePattern, stageHtml, 2 * 60 * 60 * 1000);
    mockFetch(stageHtml);

    const result = await fetchHtmlWithCache(url, {
      cachePattern,
      ttl: 30 * 60 * 1000,
    });

    expect(result.fromCache).toBe(false);
    expect(fetchCalls).toEqual([url]);
    const cached = readFileSync(filePath, "utf-8");
    const timestamp = Number(cached.match(/<!-- cache:(\d+) -->/)[1]);
    expect(Date.now() - timestamp).toBeLessThan(60 * 1000);
  });

  test("bypasses a fresh cached page when forceRefresh is set", async () => {
    const cachePattern = `force-refresh-${Date.now()}`;
    const url = "https://www.procyclingstats.com/test/force-refresh";
    const filePath = seedCache(cachePattern, stageHtml, 60 * 1000);
    mockFetch("<html>fresh network response</html>");

    const result = await fetchHtmlWithCache(url, {
      cachePattern,
      ttl: 30 * 60 * 1000,
      forceRefresh: true,
    });

    expect(result.fromCache).toBe(false);
    expect(result.html).toBe("<html>fresh network response</html>");
    expect(fetchCalls).toEqual([url]);

    // The fresh response replaces the previously cached page.
    const cached = readFileSync(filePath, "utf-8");
    expect(stripCacheComment(cached)).toContain("fresh network response");
    expect(stripCacheComment(cached)).not.toBe(stageHtml);
  });

  test("stage results refetch a stale page while the stage is live", async () => {
    const race = `ttl-live-${Date.now()}`;
    const year = new Date().getFullYear();
    const stage = 1;
    const cachePattern = `${race}-${year}-stage-${stage}`;
    seedCache(cachePattern, stageHtml, 2 * 60 * 60 * 1000);
    mockFetch(stageHtml);

    const results = await scrapeRaceStageResults(race, {
      stageUID: `${race}:${year}:${stage}`,
      raceUID: race,
      year,
      date: new Date().toISOString().slice(0, 10),
      stage,
      stageType: "",
    });

    expect(fetchCalls.length).toBe(1);
    expect(Object.keys(results).length).toBeGreaterThan(0);
  });

  test("stage results reuse a stale page once the stage is final", async () => {
    const race = `ttl-final-${Date.now()}`;
    const year = 2019;
    const stage = 1;
    const cachePattern = `${race}-${year}-stage-${stage}`;
    seedCache(cachePattern, stageHtml, 2 * 60 * 60 * 1000);
    mockFetch("<html>unexpected network response</html>");

    const results = await scrapeRaceStageResults(race, {
      stageUID: `${race}:${year}:${stage}`,
      raceUID: race,
      year,
      date: `${year}-01-01`,
      stage,
      stageType: "",
    });

    expect(fetchCalls).toEqual([]);
    expect(Object.keys(results).length).toBeGreaterThan(0);
  });

  test("stage results refetch a stale page while the race is still running", async () => {
    const race = `ttl-race-live-${Date.now()}`;
    const year = new Date().getFullYear();
    const stage = 1;
    const stageDate = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const raceEndDate = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const cachePattern = `${race}-${year}-stage-${stage}`;
    seedCache(cachePattern, stageHtml, 2 * 60 * 60 * 1000);
    mockFetch(stageHtml);

    const results = await scrapeRaceStageResults(
      race,
      {
        stageUID: `${race}:${year}:${stage}`,
        raceUID: race,
        year,
        date: stageDate,
        stage,
        stageType: "",
      },
      { raceEndDate },
    );

    expect(fetchCalls.length).toBe(1);
    expect(Object.keys(results).length).toBeGreaterThan(0);
  });

  test("stage results force-refresh a fresh cached page when requested", async () => {
    const race = `ttl-forced-${Date.now()}`;
    const year = 2019; // Final stage: normally the fresh cache would be reused
    const stage = 1;
    const cachePattern = `${race}-${year}-stage-${stage}`;
    seedCache(cachePattern, stageHtml, 60 * 1000);
    mockFetch(stageHtml);

    const results = await scrapeRaceStageResults(
      race,
      {
        stageUID: `${race}:${year}:${stage}`,
        raceUID: race,
        year,
        date: `${year}-01-01`,
        stage,
        stageType: "",
      },
      { forceRefresh: true },
    );

    expect(fetchCalls.length).toBe(1);
    expect(Object.keys(results).length).toBeGreaterThan(0);
  });

  test("resolves the race end date with the full stage race UID", () => {
    const races = {
      raceUID: (uid) =>
        uid === "test-race:2026" ? { endDate: "2026-07-27" } : null,
    };

    expect(
      resolveRaceEndDate(races, {
        raceUID: "test-race:2026",
        stageUID: "test-race:2026:1",
      }),
    ).toBe("2026-07-27");
    expect(
      resolveRaceEndDate(races, { raceUID: "other-race:2026" }),
    ).toBeNull();
  });

  test("does not cache a pending-results page", async () => {
    const race = `ttl-pending-${Date.now()}`;
    const year = new Date().getFullYear();
    const stage = 1;
    const cachePattern = `${race}-${year}-stage-${stage}`;
    const filePath = join(CACHE_DIR, `${generateCacheKey(cachePattern)}.html`);
    seededFiles.push(filePath);
    rmSync(filePath, { force: true });

    const pendingHtml =
      '<html><body><div class="page-content"><ul class="resultTabs"><li><a>GC</a></li></ul></div><div id="resultsCont"><div class="resTab"><div class="general"></div></div></div></body></html>';
    const stageDetails = {
      stageUID: `${race}:${year}:${stage}`,
      raceUID: `${race}:${year}`,
      year,
      date: new Date().toISOString().slice(0, 10),
      stage,
      stageType: "",
    };

    mockFetch(pendingHtml);
    let pendingFailure;
    try {
      await scrapeRaceStageResults(race, stageDetails);
    } catch (error) {
      pendingFailure = error;
    }

    expect(pendingFailure?.code).toBe("PENDING_RESULTS");
    expect(existsSync(filePath)).toBe(false);

    fetchCalls = [];
    globalThis.fetch = async (url) => {
      fetchCalls.push(url);
      return new Response(stageHtml, {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    };

    const results = await scrapeRaceStageResults(race, stageDetails);
    expect(fetchCalls.length).toBe(1);
    expect(Object.keys(results).length).toBeGreaterThan(0);
  });

  test("race calendar refetches a stale page for the current season", async () => {
    const year = new Date().getFullYear();
    const cachePattern = `ttl-races-live-${Date.now()}`;
    const url = "https://www.procyclingstats.com/races.php";
    seedCache(cachePattern, racesHtml, 2 * 60 * 60 * 1000);
    mockFetch(racesHtml);

    const races = await scrapeRaces(url, cachePattern, year);

    expect(fetchCalls.length).toBe(1);
    expect(races.length).toBeGreaterThan(0);
  });

  test("race calendar reuses a stale page for a past season", async () => {
    const year = 2019;
    const cachePattern = `ttl-races-final-${Date.now()}`;
    const url = "https://www.procyclingstats.com/races.php";
    seedCache(cachePattern, racesHtml, 2 * 60 * 60 * 1000);
    mockFetch("<html>unexpected network response</html>");

    const races = await scrapeRaces(url, cachePattern, year);

    expect(fetchCalls).toEqual([]);
    expect(races.length).toBeGreaterThan(0);
  });
});
