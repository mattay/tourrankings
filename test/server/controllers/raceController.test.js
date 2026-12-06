import { afterAll, beforeAll, describe, expect, it, mock } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import DataService from "@services/data/dataService";
import {
  RACE_PCS_ID,
  RACE_UID,
  RACE_YEAR,
  writeDataServiceFixtures,
} from "../../helpers/dataServiceFixtures";

let tempDir;
let originalDataDir;
let service;
let raceContent;

beforeAll(async () => {
  originalDataDir = process.env.DATA_DIR;
  tempDir = await fs.mkdtemp(
    path.join(os.tmpdir(), "tourrankings-race-content-"),
  );
  process.env.DATA_DIR = tempDir;
  await writeDataServiceFixtures(tempDir);

  service = new DataService({
    autoRefresh: false,
    watchFiles: false,
    dataDir: tempDir,
  });
  await service.initialize();

  mock.module("@services/dataServiceInstance", () => ({
    default: service,
  }));

  ({ raceContent } = await import("@server/controllers/raceController"));
});

afterAll(async () => {
  service?.dispose();

  if (originalDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDir;

  await fs.rm(tempDir, { recursive: true, force: true });
});

describe("raceContent", () => {
  it("returns race metadata without PCS URLs", () => {
    const content = raceContent(RACE_PCS_ID, RACE_YEAR);

    expect(content.race).toMatchObject({
      raceUID: RACE_UID,
      year: RACE_YEAR,
      raceName: "Fixture Tour",
      raceClass: "2.UWT",
    });
    expect(content.race).not.toHaveProperty("racePcsID");
    expect(content.race).not.toHaveProperty("racePcsUrl");
  });

  it("indexes stages by stage number and marks completed stages", () => {
    const content = raceContent(RACE_PCS_ID, RACE_YEAR);

    expect(content.stages).toHaveLength(3);
    expect(content.stages[0]).toBeUndefined();
    expect(content.stages[1]).toMatchObject({
      stage: 1,
      date: "2026-01-01",
      departure: "Start One",
      arrival: "Finish One",
      distance: 100,
      verticalMeters: 500,
      raced: true,
      viewing: false,
    });
    expect(content.stages[1]).not.toHaveProperty("stageUID");
    expect(content.stages[1]).not.toHaveProperty("stagePcsUrl");
    expect(content.stages[2]).toMatchObject({ stage: 2, raced: true });
    expect(content.stagesCompleted).toBe(2);
  });

  it("returns teams keyed by ID and riders keyed by bib", () => {
    const content = raceContent(RACE_PCS_ID, RACE_YEAR);

    expect(content.teams["team-one"]).toMatchObject({
      id: "team-one",
      name: "Team One",
      classification: "WT",
      jerseyImage: "https://www.procyclingstats.com/images/team-one.png",
    });

    expect(content.riders[1]).toMatchObject({
      bib: 1,
      rider: "First ONE",
      riderId: "rider-one",
      teamId: "team-one",
      flag: "gb",
    });
    expect(content.riders[2]).toMatchObject({ bib: 2, rider: "Second TWO" });
  });

  it("groups stage results by rider and stage number", () => {
    const content = raceContent(RACE_PCS_ID, RACE_YEAR);

    expect(content.results[1][1]).toMatchObject({
      bib: 1,
      stage: 1,
      rank: 1,
    });
    expect(content.results[1][2]).toMatchObject({
      bib: 1,
      stage: 2,
      rank: 2,
    });
    expect(content.results[2][1]).toMatchObject({
      bib: 2,
      stage: 1,
      rank: 2,
    });
    expect(content.results[2][2]).toMatchObject({
      bib: 2,
      stage: 2,
      rank: 1,
    });
  });

  it("groups each classification by rider and stage number", () => {
    const content = raceContent(RACE_PCS_ID, RACE_YEAR);

    expect(content.classifications.general[1][1]).toMatchObject({
      bib: 1,
      stage: 1,
      rank: 1,
    });
    expect(content.classifications.general[1][2]).toMatchObject({
      bib: 1,
      stage: 2,
      rank: 1,
    });

    expect(content.classifications.points[1][2]).toMatchObject({
      bib: 1,
      stage: 2,
      rank: 2,
    });
    expect(content.classifications.mountains[1][2]).toMatchObject({
      bib: 1,
      stage: 2,
      rank: 2,
    });
    expect(content.classifications.youth[1][2]).toMatchObject({
      bib: 1,
      stage: 2,
      rank: 1,
    });

    expect(content.classifications.team["team-one"][1]).toMatchObject({
      team: "team-one",
      stage: 1,
      rank: 1,
    });
    expect(content.classifications.team["team-one"][2]).toMatchObject({
      team: "team-one",
      stage: 2,
      rank: 1,
    });
  });

  it("returns an empty payload for an unknown race", () => {
    const content = raceContent("missing-race", RACE_YEAR);

    expect(content.race).toBeUndefined();
    expect(content.stages).toEqual([]);
    expect(content.riders).toEqual({});
    expect(content.teams).toEqual({});
    expect(content.results).toEqual([]);
    expect(content.classifications.general).toEqual([]);
    expect(content.classifications.team).toEqual({});
  });
});
