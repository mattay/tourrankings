import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import DataService from "@services/data/dataService";
import {
  RACE_PCS_ID,
  RACE_UID,
  RACE_YEAR,
  STAGE_UID_1,
  STAGE_UID_2,
  writeDataServiceFixtures,
} from "../helpers/dataServiceFixtures";

const EMPTY_RACES_CSV =
  "Race UID,Year,Start Date,End Date,Race Class,Race Name,Race Pcs ID,Race Pcs Url\n";

/** A CSV whose rows cannot be indexed because the Race UID column is absent. */
const MALFORMED_RACES_CSV =
  "Year,Start Date,End Date,Race Class,Race Name,Race Pcs ID,Race Pcs Url\n" +
  "2026,2026-01-01,2026-01-02,2.UWT,Fixture Tour,fixture-race,https://example.test\n";

describe("DataService CSV loading", () => {
  let tempDir;
  let service;
  let originalDataDir;

  beforeEach(async () => {
    originalDataDir = process.env.DATA_DIR;
    tempDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "tourrankings-data-service-"),
    );
    process.env.DATA_DIR = tempDir;
    await writeDataServiceFixtures(tempDir);
  });

  afterEach(async () => {
    service?.dispose();
    service = null;

    if (originalDataDir === undefined) delete process.env.DATA_DIR;
    else process.env.DATA_DIR = originalDataDir;

    await fs.rm(tempDir, { recursive: true, force: true });
  });

  async function initializeService() {
    service = new DataService({
      autoRefresh: false,
      watchFiles: false,
      dataDir: tempDir,
    });
    await service.initialize();
    return service;
  }

  it("loads every model it owns", async () => {
    await initializeService();

    expect(service.isInitialized).toBe(true);
    expect(service.races.rows).toHaveLength(1);
    expect(service.stages.rows).toHaveLength(2);
    expect(service.raceRiders.rows).toHaveLength(2);
    expect(service.riders.rows).toHaveLength(2);
    expect(service.teams.rows).toHaveLength(1);
    expect(service.stageResults.rows).toHaveLength(4);
    expect(service.classificationGeneral.rows).toHaveLength(4);
    expect(service.classificationPoints.rows).toHaveLength(4);
    expect(service.classificationMountain.rows).toHaveLength(4);
    expect(service.classificationYouth.rows).toHaveLength(4);
    expect(service.classificationTeam.rows).toHaveLength(2);
  });

  it("finds races by season, PCS ID and UID", async () => {
    await initializeService();

    const season = service.seasonRaces(RACE_YEAR);
    expect(season).toHaveLength(1);
    expect(season[0].raceUID).toBe(RACE_UID);

    expect(
      service.raceDetails({ racePcsID: RACE_PCS_ID, year: RACE_YEAR }),
    ).toMatchObject({ raceUID: RACE_UID, raceName: "Fixture Tour" });

    expect(service.raceDetails({ raceUID: RACE_UID })).toMatchObject({
      raceUID: RACE_UID,
      year: RACE_YEAR,
    });
  });

  it("loads stages in race order with typed numeric fields", async () => {
    await initializeService();

    const stages = service.raceStages(RACE_UID);

    expect(stages).toHaveLength(2);
    expect(stages[0]).toMatchObject({
      stageUID: STAGE_UID_1,
      stage: 1,
      distance: 100,
      verticalMeters: 500,
    });
    expect(stages[1]).toMatchObject({
      stageUID: STAGE_UID_2,
      stage: 2,
      distance: 120,
      verticalMeters: 800,
    });
  });

  it("joins race riders with rider names", async () => {
    await initializeService();

    const riders = service.ridersInRace(RACE_UID);

    expect(riders).toHaveLength(2);
    expect(riders[0]).toMatchObject({
      bib: 1,
      riderPcsId: "rider-one",
      teamPcsId: "team-one",
      surname: "ONE",
      firstNames: "First",
    });
    expect(riders[1]).toMatchObject({ bib: 2, surname: "TWO" });
  });

  it("loads the team for a race rider", async () => {
    await initializeService();

    expect(service.raceTeam("team-one")).toMatchObject({
      teamPcsId: "team-one",
      name: "Team One",
      classification: "WT",
    });
  });

  it("groups stage results and classifications by stage number", async () => {
    await initializeService();

    const results = service.raceResults(RACE_UID);
    expect(results[1]).toHaveLength(2);
    expect(results[1][0]).toMatchObject({ bib: 1, stage: 1, rank: 1 });
    expect(results[2][0]).toMatchObject({ bib: 2, stage: 2, rank: 1 });

    const general = service.raceClassificationsGeneral(RACE_UID);
    expect(general[1][0]).toMatchObject({ bib: 1, stage: 1, rank: 1 });
    expect(general[2][0]).toMatchObject({ bib: 1, stage: 2, rank: 1 });

    const points = service.raceClassificationsPoints(RACE_UID);
    expect(points[1][0]).toMatchObject({ bib: 1, stage: 1, rank: 1 });
    expect(points[2][0]).toMatchObject({ bib: 2, stage: 2, rank: 1 });

    const mountains = service.raceClassificationsMountain(RACE_UID);
    expect(mountains[1][0]).toMatchObject({ bib: 1, stage: 1, rank: 1 });
    expect(mountains[2][0]).toMatchObject({ bib: 2, stage: 2, rank: 1 });

    const youth = service.raceClassificationsYouth(RACE_UID);
    expect(youth[1][0]).toMatchObject({ bib: 1, stage: 1, rank: 1 });
    expect(youth[2][0]).toMatchObject({ bib: 1, stage: 2, rank: 1 });

    const teams = service.raceClassificationsTeams(RACE_UID);
    expect(teams[1][0]).toMatchObject({
      team: "team-one",
      stage: 1,
      rank: 1,
    });
    expect(teams[2][0]).toMatchObject({
      team: "team-one",
      stage: 2,
      rank: 1,
    });
  });

  it("creates and loads an empty model when a CSV file is missing", async () => {
    const missingFile = path.join(tempDir, "races.csv");
    await fs.rm(missingFile);

    await initializeService();

    await expect(fs.stat(missingFile)).resolves.toBeDefined();
    expect(service.races.rows).toEqual([]);
    expect(service.seasonRaces(RACE_YEAR)).toEqual([]);
  });

  it("loads a CSV with headers but no data rows", async () => {
    await writeDataServiceFixtures(tempDir, {
      "races.csv": EMPTY_RACES_CSV,
    });

    await initializeService();

    expect(service.races.rows).toEqual([]);
    expect(service.seasonRaces(RACE_YEAR)).toEqual([]);
  });

  it("rejects initialization when a CSV row cannot be indexed", async () => {
    await writeDataServiceFixtures(tempDir, {
      "races.csv": MALFORMED_RACES_CSV,
    });

    service = new DataService({
      autoRefresh: false,
      watchFiles: false,
      dataDir: tempDir,
    });

    await expect(service.initialize()).rejects.toThrow(
      "Failed to initialize data service",
    );
    expect(service.isInitialized).toBe(false);
  });
});
