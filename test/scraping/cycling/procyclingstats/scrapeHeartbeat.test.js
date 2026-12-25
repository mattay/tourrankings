import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { collectRace, runCli } from "src/scrappers/scrape_proCyclingStats";
import { statusOfLastScrape } from "src/server/controllers/health/heartbeat";

const YEAR = new Date().getFullYear();
const RACE_UID = `test-race:${YEAR}`;
const STAGE_UID = `${RACE_UID}:1`;
const COMPLETED_HEARTBEAT = "last-scrape-completed.txt";

const originalEnv = {
  LOG_DIR: process.env.LOG_DIR,
  FEATURE_DISABLED_RACES: process.env.FEATURE_DISABLED_RACES,
  FEATURE_DISABLED_STAGES: process.env.FEATURE_DISABLED_STAGES,
  FEATURE_DISABLED_STARTLIST: process.env.FEATURE_DISABLED_STARTLIST,
  FEATURE_DISABLED_RESULTS: process.env.FEATURE_DISABLED_RESULTS,
  RESULTS_POLL_START_OFFSET: process.env.RESULTS_POLL_START_OFFSET,
  STAGE_GRACE_PERIOD: process.env.STAGE_GRACE_PERIOD,
  SCRAPE_RECOVER_STALE: process.env.SCRAPE_RECOVER_STALE,
};

let logDir;

/**
 * Build an ISO date relative to today.
 * @param {number} days - Days from today.
 * @returns {string} ISO date (YYYY-MM-DD).
 */
function dateFromToday(days) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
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
    endDate: dateFromToday(0),
    raceName: "Test Race",
    stages: [stage],
  };
  const emptyModel = { read: async () => {}, update: async () => {} };

  return {
    races: {
      ...emptyModel,
      raceUID: (uid) => (uid === RACE_UID ? race : null),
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

/**
 * Build a minimal race entry for race-collection tests.
 * @param {string} name - Race PCS id and display name.
 * @returns {Object} Race data.
 */
function makeRace(name) {
  return {
    raceUID: `${name}:${YEAR}`,
    racePcsID: name,
    year: YEAR,
    startDate: dateFromToday(-1),
    endDate: dateFromToday(0),
    raceName: name,
    stages: [],
  };
}

/**
 * Build models whose race write throws, exercising collectRacesBatch's catch.
 * @param {Object} race - Race placed into a single group.
 * @param {"past" | "upcoming"} group - Group that receives the race.
 * @returns {Object} Models for one scrape run.
 */
function makeFailingRaceModels(race, group) {
  const models = makeModels();
  models.races = {
    ...models.races,
    past: () => (group === "past" ? [race] : []),
    inProgress: () => [],
    upcoming: () => (group === "upcoming" ? [race] : []),
  };
  models.raceStages = {
    ...models.raceStages,
    stagesInRace: () => [],
    update: async () => {
      throw new Error("race stage update failed");
    },
  };
  return models;
}

/**
 * Run the CLI with injected models (stage results disabled).
 * @param {Object} models - Models override.
 * @param {Array<number>} exitCodes - Receives requested exit codes.
 * @returns {Promise<Object>} Scrape result.
 */
function runWithModels(models, exitCodes) {
  return runCli({
    parseCli: () => ({ startSeason: YEAR }),
    createModels: () => models,
    exit: (code) => exitCodes.push(code),
  });
}

/**
 * Run the CLI with injected models and stage scraper.
 * @param {Object} models - Models override.
 * @param {Function} scrapeStageResults - Stage results scraper override.
 * @param {Array<number>} exitCodes - Receives requested exit codes.
 * @returns {Promise<Object>} Scrape result.
 */
function runWithStageResults(models, scrapeStageResults, exitCodes) {
  return runCli({
    parseCli: () => ({ startSeason: YEAR }),
    createModels: () => models,
    scrapeStageResults,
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

  it("attempts a failed heartbeat when the completed heartbeat write fails", async () => {
    const exitCodes = [];
    const labels = [];
    const result = await runWithHeartbeat((label) => {
      labels.push(label);
      return label !== "completed";
    }, exitCodes);

    expect(result).toEqual({ failed: true, failures: 1 });
    expect(exitCodes).toEqual([1]);
    expect(labels).toEqual(["started", "completed", "failed"]);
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

describe("quiet race collection", () => {
  beforeEach(() => {
    process.env.FEATURE_DISABLED_STAGES = "true";
    process.env.FEATURE_DISABLED_STARTLIST = "true";
    process.env.FEATURE_DISABLED_RESULTS = "true";
  });

  it("fails the run for a persistence failure on an upcoming race", async () => {
    const exitCodes = [];
    const result = await runWithModels(
      makeFailingRaceModels(makeRace("upcoming"), "upcoming"),
      exitCodes,
    );

    expect(result).toEqual({ failed: true, failures: 1 });
    expect(exitCodes).toEqual([1]);
  });

  it("fails the run for the same error on a past race", async () => {
    const exitCodes = [];
    const result = await runWithModels(
      makeFailingRaceModels(makeRace("past"), "past"),
      exitCodes,
    );

    expect(result).toEqual({ failed: true, failures: 1 });
    expect(exitCodes).toEqual([1]);
  });
});

describe("stage results recovery refresh", () => {
  it("passes forceRefresh to the stage scraper in recovery mode", async () => {
    process.env.SCRAPE_RECOVER_STALE = "true";
    const calls = [];
    const result = await run(async (...args) => {
      calls.push(args);
      return { stage: [{ stageUID: STAGE_UID, rank: 1, bib: 1 }] };
    }, []);

    expect(result.failed).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0][2]).toEqual({
      forceRefresh: true,
      raceEndDate: dateFromToday(0),
    });
  });

  it("does not request a refresh outside recovery mode", async () => {
    process.env.SCRAPE_RECOVER_STALE = "false";
    const calls = [];
    await run(async (...args) => {
      calls.push(args);
      return { stage: [{ stageUID: STAGE_UID, rank: 1, bib: 1 }] };
    }, []);

    expect(calls).toHaveLength(1);
    expect(calls[0][2]).toEqual({
      forceRefresh: false,
      raceEndDate: dateFromToday(0),
    });
  });
});

describe("collectRace failure policy", () => {
  beforeEach(() => {
    delete process.env.FEATURE_DISABLED_STAGES;
    process.env.FEATURE_DISABLED_STARTLIST = "true";
  });

  it("does not record a stage failure for an upcoming race", async () => {
    const run = { failures: 0 };
    const result = await collectRace(
      "upcoming",
      YEAR,
      null,
      null,
      true,
      run,
      async () => {
        throw new Error("stages not published");
      },
    );

    expect(result.stages).toEqual([]);
    expect(run.failures).toBe(0);
  });

  it("records a stage failure for a past race", async () => {
    const run = { failures: 0 };
    await collectRace("past", YEAR, null, null, false, run, async () => {
      throw new Error("stages unavailable");
    });

    expect(run.failures).toBe(1);
  });

  it("records empty stage and startlist responses for a past race", async () => {
    delete process.env.FEATURE_DISABLED_STARTLIST;
    const run = { failures: 0 };
    await collectRace(
      "past",
      YEAR,
      null,
      null,
      false,
      run,
      async () => [],
      async () => [],
    );

    expect(run.failures).toBe(2);
  });

  it("ignores empty stage and startlist responses for an upcoming race", async () => {
    delete process.env.FEATURE_DISABLED_STARTLIST;
    const run = { failures: 0 };
    await collectRace(
      "upcoming",
      YEAR,
      null,
      null,
      true,
      run,
      async () => [],
      async () => [],
    );

    expect(run.failures).toBe(0);
  });
});

describe("stage result race end date", () => {
  it("falls back to the stage date when no race record exists", async () => {
    process.env.SCRAPE_RECOVER_STALE = "false";
    const models = makeModels();
    models.races.raceUID = () => null;
    const stage = models.raceStages.getStage(STAGE_UID);
    stage.date = dateFromToday(-5);
    const calls = [];

    const result = await runWithStageResults(
      models,
      async (...args) => {
        calls.push(args);
        return { stage: [{ stageUID: STAGE_UID, rank: 1, bib: 1 }] };
      },
      [],
    );

    expect(result.failed).toBe(false);
    expect(calls[0][2]).toEqual({
      forceRefresh: false,
      raceEndDate: stage.date,
    });
  });
});

describe("pending stage results", () => {
  /**
   * Build an error with a code, as thrown by the stage scraper.
   * @param {string|number} code - Error code.
   * @returns {Error} Coded error.
   */
  function codedError(code) {
    const error = new Error("stage results unavailable");
    error.code = code;
    return error;
  }

  it("completes the run when results are not published yet", async () => {
    const exitCodes = [];
    const result = await run(async () => {
      throw codedError("PENDING_RESULTS");
    }, exitCodes);

    expect(result).toEqual({ failed: false, failures: 0 });
    expect(exitCodes).toEqual([]);
    const heartbeat = await fs.readFile(
      path.join(logDir, "last-scrape.txt"),
      "utf8",
    );
    expect(heartbeat).toContain("completed");
    expect(heartbeat).not.toContain("failed");
  });

  it("fails the run when the stage scraper returns null", async () => {
    const exitCodes = [];
    const result = await run(async () => null, exitCodes);

    expect(result).toEqual({ failed: true, failures: 1 });
    expect(exitCodes).toEqual([1]);
    const heartbeat = await fs.readFile(
      path.join(logDir, "last-scrape.txt"),
      "utf8",
    );
    expect(heartbeat).toContain("failed");
  });

  it("fails the run for malformed results", async () => {
    const exitCodes = [];
    const result = await run(async () => {
      throw codedError("MALFORMED_RESULTS");
    }, exitCodes);

    expect(result).toEqual({ failed: true, failures: 1 });
    expect(exitCodes).toEqual([1]);
    const heartbeat = await fs.readFile(
      path.join(logDir, "last-scrape.txt"),
      "utf8",
    );
    expect(heartbeat).toContain("failed");
  });

  it("fails the run for a 403 response", async () => {
    const exitCodes = [];
    const result = await run(async () => {
      throw codedError(403);
    }, exitCodes);

    expect(result).toEqual({ failed: true, failures: 1 });
    expect(exitCodes).toEqual([1]);
  });
});
