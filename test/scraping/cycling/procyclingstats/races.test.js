import { expect, test, describe, beforeAll, afterAll, afterEach } from "bun:test";
import { readFile, rm, writeFile } from "fs/promises";
import { join } from "path";
import { generateCacheKey } from "@scrappers/html/cache";
import { CONFIG } from "@scrappers/html/config";
import {
  collectWorldTourRaces,
  extractRacesFromHtml,
} from "src/scrappers/source/proCyclingStats/races";
import { Races } from "src/models/races";

const TEST_DATA_DIR = process.env.TEST_DATA_DIR || "./temp/tests/";

// Shared test data for both HTML parsing and CSV output tests
const TEST_CASES_SEASON_RACES = [
  {
    filterYear: 2025,
    filterClass: "2.UWT",
    html: "test/scraping/cycling/procyclingstats/html/races-2025-2.UWT.html",
    races: {
      json: "test/scraping/cycling/procyclingstats/fixtures/races-2025/2025/races-2025-2.UWT.json",
      csv: "test/scraping/cycling/procyclingstats/fixtures/races-2025/2025/races-2025-2.UWT.csv",
    },
  },
];

describe.each(TEST_CASES_SEASON_RACES)(
  "Season races [$filterYear $filterClass] parse HTML",
  (data) => {
    let html, expectedResults, races;

    beforeAll(async () => {
      html = await Bun.file(data.html).text();
      expectedResults = await Bun.file(data.races.json).json();
      races = extractRacesFromHtml(html, data.filterYear);
    });

    test("Should return an array of world tour races", () => {
      expect(races).toBeInstanceOf(Array);
      expect(races.length).toBeGreaterThan(0);
    });

    test("Should match expected JSON", () => {
      expect(races).toEqual(expectedResults);
    });
  },
);

describe.each(TEST_CASES_SEASON_RACES)(
  "Season races [$filterYear $filterClass] save CSV",
  (data) => {
    let racesData, originalDataDir;

    beforeAll(async () => {
      originalDataDir = process.env.DATA_DIR;
      process.env.DATA_DIR = TEST_DATA_DIR;

      racesData = await Bun.file(data.races.json).json();
      const races = new Races();
      await races.update(racesData);
    });

    afterAll(async () => {
      process.env.DATA_DIR = originalDataDir;
      try {
        await rm(TEST_DATA_DIR, { recursive: true, force: true });
      } catch (error) {
        console.error(
          `Failed to cleanup test directory ${TEST_DATA_DIR}:`,
          error,
        );
      }
    });

    test("Should write correct CSV headers", async () => {
      const csvContent = await Bun.file(`${TEST_DATA_DIR}/races.csv`).text();
      const headers = csvContent.split("\n")[0];
      expect(headers).toBe(
        "Race UID,Year,Start Date,End Date,Race Class,Race Name,Race Pcs ID,Race Pcs Url",
      );
    });

    test("Should match expected CSV content", async () => {
      const actual = await Bun.file(`${TEST_DATA_DIR}/races.csv`).text();
      const expected = await Bun.file(data.races.csv).text();
      expect(actual).toBe(expected);
    });
  },
);

describe("collectWorldTourRaces calendar write failures", () => {
  const originalFetch = globalThis.fetch;
  const originalWait = CONFIG.wait;
  const CACHE_DIR = process.env.HTML_CACHE_DIR || "./data/html";
  const seasonYear = 2026;
  const cachePattern = `pcs-races-${seasonYear}-2_UWT`;
  const cachePath = join(CACHE_DIR, `${generateCacheKey(cachePattern)}.html`);
  let originalCache;

  beforeAll(async () => {
    CONFIG.wait = 0;
    try {
      originalCache = await readFile(cachePath);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      originalCache = null;
    }
    await rm(cachePath, { force: true });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  afterAll(async () => {
    CONFIG.wait = originalWait;
    if (originalCache) {
      await writeFile(cachePath, originalCache);
    } else {
      await rm(cachePath, { force: true });
    }
  });

  test("rejects when the calendar cannot be persisted", async () => {
    const calendarHtml = await Bun.file(TEST_CASES_SEASON_RACES[0].html).text();
    globalThis.fetch = async () =>
      new Response(calendarHtml, {
        status: 200,
        headers: { "content-type": "text/html" },
      });

    const writeFailure = new Error("calendar write failed");
    const races = {
      update: async () => {
        throw writeFailure;
      },
    };

    let failure;
    try {
      await collectWorldTourRaces(races, seasonYear);
    } catch (error) {
      failure = error;
    }

    expect(failure).toBe(writeFailure);
  });
});
