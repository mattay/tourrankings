import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { stagesWithoutResults } from "src/scrappers/scrape_proCyclingStats";

const YEAR = new Date().getFullYear();
const RACE_UID = `test-race:${YEAR}`;
const STAGE_UID = `${RACE_UID}:1`;
const STARTERS = 3;

const originalEnv = {
  RESULTS_POLL_START_OFFSET: process.env.RESULTS_POLL_START_OFFSET,
  STAGE_GRACE_PERIOD: process.env.STAGE_GRACE_PERIOD,
  SCRAPE_RECOVER_STALE: process.env.SCRAPE_RECOVER_STALE,
};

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
 * Build result rows for a stage.
 * @param {number} count - Number of rows to create.
 * @returns {Array<Object>} Result rows.
 */
function resultRows(count) {
  return Array.from({ length: count }, (_, index) => ({
    stageUID: STAGE_UID,
    rank: index + 1,
    bib: index + 1,
  }));
}

/**
 * Build the minimal models used by stagesWithoutResults().
 * @param {Object} options - Fixture options.
 * @param {string} options.stageDate - Stage date.
 * @param {string} options.endDate - Race end date.
 * @param {Array<Object>} options.rankings - Stored stage result rows.
 * @param {number} [options.starters] - Number of riders in the startlist.
 * @returns {Object} Models and season.
 */
function makeModels({ stageDate, endDate, rankings, starters = STARTERS }) {
  const stage = {
    stageUID: STAGE_UID,
    raceUID: RACE_UID,
    year: YEAR,
    date: stageDate,
    stage: 1,
  };
  const race = {
    raceUID: RACE_UID,
    year: YEAR,
    startDate: stageDate,
    endDate,
    stages: [stage],
  };

  return {
    year: YEAR,
    races: {
      past: (season) => (season === YEAR ? [race] : []),
      inProgress: () => [],
    },
    raceStages: {
      stagesInRace: (raceUID) => (raceUID === RACE_UID ? [stage] : []),
    },
    raceStageResults: {
      getStageRankings: () => rankings,
    },
    raceRiders: {
      ridersInRace: () => Array.from({ length: starters }, () => ({})),
    },
  };
}

/**
 * Run the polling selection with the supplied fixture.
 * @param {Object} options - Fixture options.
 * @returns {Array<string>} Stage UIDs selected for polling.
 */
function poll(options) {
  const { year, ...models } = makeModels(options);
  return stagesWithoutResults(
    models.races,
    models.raceStages,
    models.raceStageResults,
    year,
    models.raceRiders,
  );
}

beforeEach(() => {
  process.env.RESULTS_POLL_START_OFFSET = "1";
  process.env.STAGE_GRACE_PERIOD = "1";
  delete process.env.SCRAPE_RECOVER_STALE;
});

afterEach(() => {
  for (const [name, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe("stagesWithoutResults", () => {
  it("keeps polling a stage with one partial row until the full set is stored", () => {
    const fixture = {
      stageDate: dateFromToday(0),
      endDate: dateFromToday(2),
      rankings: resultRows(1),
    };

    expect(poll(fixture)).toEqual([STAGE_UID]);

    // The next scrape stores the complete result set for the same stage.
    fixture.rankings = resultRows(STARTERS);
    expect(poll(fixture)).toEqual([]);
  });

  it("polls a stage with no stored results at all", () => {
    expect(
      poll({
        stageDate: dateFromToday(0),
        endDate: dateFromToday(2),
        rankings: [],
      }),
    ).toEqual([STAGE_UID]);
  });

  it("stops polling an incomplete stage once the race's grace period has passed", () => {
    expect(
      poll({
        stageDate: dateFromToday(-6),
        endDate: dateFromToday(-5),
        rankings: resultRows(1),
      }),
    ).toEqual([]);
  });

  it("does not poll a stage before the configured start offset", () => {
    expect(
      poll({
        stageDate: dateFromToday(5),
        endDate: dateFromToday(6),
        rankings: [],
      }),
    ).toEqual([]);
  });

  it("keeps a past-cutoff stage with no rankings ineligible without the recovery switch", () => {
    expect(
      poll({
        stageDate: dateFromToday(-6),
        endDate: dateFromToday(-5),
        rankings: [],
      }),
    ).toEqual([]);
  });

  it("makes a past-cutoff stage with incomplete results eligible with SCRAPE_RECOVER_STALE", () => {
    process.env.SCRAPE_RECOVER_STALE = "true";
    expect(
      poll({
        stageDate: dateFromToday(-6),
        endDate: dateFromToday(-5),
        rankings: resultRows(1),
      }),
    ).toEqual([STAGE_UID]);
  });

  it("does not make a past-cutoff stage eligible with complete results even during recovery", () => {
    process.env.SCRAPE_RECOVER_STALE = "true";
    expect(
      poll({
        stageDate: dateFromToday(-6),
        endDate: dateFromToday(-5),
        rankings: resultRows(STARTERS),
      }),
    ).toEqual([]);
  });
});
