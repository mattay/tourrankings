import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runCli } from "src/scrappers/scrape_proCyclingStats";
import { statusOfLastScrape } from "src/server/controllers/health/heartbeat";

const YEAR = new Date().getFullYear();
const RACE_UID = `test-race:${YEAR}`;
const STAGE_UID = `${RACE_UID}:1`;
const COMPLETED_HEARTBEAT = "last-scrape-completed.txt";

const originalEnv = {
  LOG_DIR: process.env.LOG_DIR,
  FEATURE_DISABLED_RACES: process.env.FEATURE_DISABLED_RACES,
  RESULTS_POLL_START_OFFSET: process.env.RESULTS_POLL_START_OFFSET,
  STAGE_GRACE_PERIOD: process.env.STAGE_GRACE_PERIOD,
};

let logDir;

/**
 * Build an ISO date relative to today.
 * @param {number} days - Days from today.
 * @returns {string} ISO date (YYYY-MM-DD).
 */
function dateFromToday(days) {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * Build models with one stage that still needs results.
 * @returns {Object} Models for one scrape run.
 */
function makeModels() {
  const stage = {
    stageUID: STAGE_UID,
    raceUID: RACE_UID,
    year: YEAR,
    date: dateFromToday(-1),
    stage: 1,
    stageType: "p2",
  };
  const race = {
    raceUID: RACE_UID,
    year: YEAR,
    startDate: dateFromToday(-1),
    endDate: dateFromToday(-1),
    raceName: "Test Race",
    stages: [stage],
  };
  const emptyModel = { read: async () => {}, update: async () => {} };

  return {
    races: {
      ...emptyModel,
      past: () => [race],
      inProgress: () => [],
      upcoming: () => [],
    },
    raceStages: {
      ...emptyModel,
      stagesInRace: () => [stage],
      getStage: (stageUID) => (stageUID === STAGE_UID ? stage : null),
    },
    raceStageResults: {
      ...emptyModel,
      getStageRankings: () => [],
    },
    raceRiders: {
      ...emptyModel,
      ridersInRace: () => [{ bib: 1 }, { bib: 2 }],
    },
    teams: emptyModel,
    riders: emptyModel,
    raceStageGeneral: emptyModel,
    raceStagePoints: emptyModel,
    raceStageMountain: emptyModel,
    raceStageYouth: emptyModel,
    raceStageTeam: emptyModel,
    raceStageLocationPoints: emptyModel,
    raceStageLocationMountains: emptyModel,
    raceStageLocationPointsResults: emptyModel,
    raceStageLocationMountainsResults: emptyModel,
  };
}

/**
 * Run the CLI with injected models and stage scraper.
 * @param {Function} scrapeStageResults - Stage results scraper override.
 * @param {Array<number>} exitCodes - Receives requested exit codes.
 * @returns {Promise<Object>} Scrape result.
 */
function run(scrapeStageResults, exitCodes) {
  return runCli({
    parseCli: () => ({ startSeason: YEAR }),
    createModels: makeModels,
    scrapeStageResults,
    exit: (code) => exitCodes.push(code),
  });
}

/**
 * Run the CLI with an injected heartbeat writer.
 * @param {Function} heartbeat - Heartbeat writer override.
 * @param {Array<number>} exitCodes - Receives requested exit codes.
 * @returns {Promise<Object>} Scrape result.
 */
function runWithHeartbeat(heartbeat, exitCodes) {
  return runCli({
    parseCli: () => ({ startSeason: YEAR }),
    createModels: makeModels,
    scrapeStageResults: async () => ({
      stage: [{ stageUID: STAGE_UID, rank: 1, bib: 1 }],
    }),
    heartbeat,
    exit: (code) => exitCodes.push(code),
  });
}

beforeEach(async () => {
  logDir = await fs.mkdtemp(path.join(os.tmpdir(), "tourrankings-scrape-"));
  process.env.LOG_DIR = logDir;
  process.env.FEATURE_DISABLED_RACES = "true";
  process.env.RESULTS_POLL_START_OFFSET = "1";
  process.env.STAGE_GRACE_PERIOD = "1";
});

afterEach(async () => {
  for (const [name, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await fs.rm(logDir, { recursive: true, force: true });
});

describe("scrape run heartbeat", () => {
  it("writes a failed heartbeat and requests a non-zero exit when a stage fails", async () => {
    const exitCodes = [];
    const result = await run(async () => {
      throw new Error("table.sort is not a function");
    }, exitCodes);

    expect(result).toEqual({ failed: true, failures: 1 });
    expect(exitCodes).toEqual([1]);

    const heartbeat = await fs.readFile(
      path.join(logDir, "last-scrape.txt"),
      "utf8",
    );
    expect(heartbeat).toMatch(
      /^\d{4}-\d{2}-\d{2}T[\d:.]+Z failed\n$/,
    );
    expect(heartbeat).not.toContain("completed");

    const health = await statusOfLastScrape({ logDir });
    expect(health.status).toBe("unhealthy");
  });

  it("still writes a completed heartbeat and exits normally on success", async () => {
    const exitCodes = [];
    const result = await run(
      async () => ({ stage: [{ stageUID: STAGE_UID, rank: 1, bib: 1 }] }),
      exitCodes,
    );

    expect(result).toEqual({ failed: false, failures: 0 });
    expect(exitCodes).toEqual([]);

    const heartbeat = await fs.readFile(
      path.join(logDir, "last-scrape.txt"),
      "utf8",
    );
    expect(heartbeat).toContain("completed");

    const completed = await fs.readFile(
      path.join(logDir, COMPLETED_HEARTBEAT),
      "utf8",
    );
    expect(completed).toMatch(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z completed\n$/);
  });

  it("reports the last successful completion after a later failed run", async () => {
    const exitCodes = [];
    const successful = await run(
      async () => ({ stage: [{ stageUID: STAGE_UID, rank: 1, bib: 1 }] }),
      exitCodes,
    );
    expect(successful.failed).toBe(false);

    const completedPath = path.join(logDir, COMPLETED_HEARTBEAT);
    const completedAt = await fs.readFile(completedPath, "utf8");

    const failed = await run(async () => {
      throw new Error("table.sort is not a function");
    }, exitCodes);
    expect(failed.failed).toBe(true);

    expect(await fs.readFile(completedPath, "utf8")).toBe(completedAt);
    const statusFile = await fs.readFile(
      path.join(logDir, "last-scrape.txt"),
      "utf8",
    );
    expect(statusFile).toContain("failed");

    const health = await statusOfLastScrape({ logDir });
    expect(health.status).toBe("unhealthy");
    expect(health.lastRunAt).toBe(completedAt.trim().split(/\s+/)[0]);
  });

  it("fails the run and exits non-zero when the terminal heartbeat write returns false", async () => {
    const exitCodes = [];
    const result = await runWithHeartbeat(() => false, exitCodes);

    expect(result).toEqual({ failed: true, failures: 1 });
    expect(exitCodes).toEqual([1]);
  });

  it("fails the run when the terminal heartbeat write throws", async () => {
    const exitCodes = [];
    const result = await runWithHeartbeat((label) => {
      if (label === "started") return true;
      throw new Error("disk full");
    }, exitCodes);

    expect(result).toEqual({ failed: true, failures: 1 });
    expect(exitCodes).toEqual([1]);
  });
});
