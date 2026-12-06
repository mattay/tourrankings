import fs from "node:fs/promises";
import path from "node:path";

export const RACE_UID = "fixture-race:2026";
export const RACE_PCS_ID = "fixture-race";
export const RACE_YEAR = 2026;
export const STAGE_UID_1 = `${RACE_UID}:1`;
export const STAGE_UID_2 = `${RACE_UID}:2`;

/**
 * Minimal but coherent CSV fixture set for the models DataService owns.
 * Values intentionally avoid commas so the fixture writer can stay simple.
 */
const FIXTURES = {
  "races.csv": {
    headers: [
      "Race UID",
      "Year",
      "Start Date",
      "End Date",
      "Race Class",
      "Race Name",
      "Race Pcs ID",
      "Race Pcs Url",
    ],
    rows: [
      [
        RACE_UID,
        RACE_YEAR,
        "2026-01-01",
        "2026-01-02",
        "2.UWT",
        "Fixture Tour",
        RACE_PCS_ID,
        "https://www.procyclingstats.com/race/fixture-race/2026",
      ],
    ],
  },
  "raceStages.csv": {
    headers: [
      "Race UID",
      "Stage UID",
      "Year",
      "Date",
      "Stage",
      "Stage Type",
      "Parcours Type",
      "Departure",
      "Arrival",
      "Distance",
      "Vertical Meters",
      "Stage Pcs Url",
    ],
    rows: [
      [
        RACE_UID,
        STAGE_UID_1,
        RACE_YEAR,
        "2026-01-01",
        1,
        "",
        "p1",
        "Start One",
        "Finish One",
        100,
        500,
        "https://www.procyclingstats.com/race/fixture-race/2026/stage-1",
      ],
      [
        RACE_UID,
        STAGE_UID_2,
        RACE_YEAR,
        "2026-01-02",
        2,
        "",
        "p2",
        "Start Two",
        "Finish Two",
        120,
        800,
        "https://www.procyclingstats.com/race/fixture-race/2026/stage-2",
      ],
    ],
  },
  "raceStageResults.csv": {
    headers: [
      "Stage UID",
      "Stage",
      "Rank",
      "GC",
      "Timelag",
      "Bib",
      "UCI",
      "Points",
      "Bonis",
      "Time",
    ],
    rows: [
      [STAGE_UID_1, 1, 1, "0:00", "+0:00", 1, 100, 80, 10, "03:00:00"],
      [STAGE_UID_1, 1, 2, "0:10", "+0:10", 2, 70, 50, 6, "03:00:10"],
      [STAGE_UID_2, 2, 1, "0:00", "+0:00", 2, 100, 80, 10, "03:10:00"],
      [STAGE_UID_2, 2, 2, "0:10", "+0:10", 1, 70, 50, 6, "03:10:10"],
    ],
  },
  "raceStageClassificationGeneral.csv": {
    headers: [
      "Stage UID",
      "Stage",
      "Rank",
      "Previous Stage Ranking",
      "Delta",
      "Bib",
      "UCI",
      "Bonis",
      "Time",
      "Time Wonlost",
    ],
    rows: [
      [STAGE_UID_1, 1, 1, "", "", 1, 100, 10, "03:00:00", ""],
      [STAGE_UID_1, 1, 2, "", "", 2, 70, 6, "03:00:10", ""],
      [STAGE_UID_2, 2, 1, 1, "", 1, 200, 20, "06:00:00", ""],
      [STAGE_UID_2, 2, 2, 2, "", 2, 140, 12, "06:00:10", ""],
    ],
  },
  "raceStageClassificationPoints.csv": {
    headers: [
      "Stage UID",
      "Stage",
      "Rank",
      "Previous Stage Ranking",
      "Delta",
      "Bib",
      "Points",
      "DeltaPoints",
      "Bonis",
      "Time",
    ],
    rows: [
      [STAGE_UID_1, 1, 1, "", "", 1, 80, "", 10, "03:00:00"],
      [STAGE_UID_1, 1, 2, "", "", 2, 50, "", 6, "03:00:10"],
      [STAGE_UID_2, 2, 1, 1, "", 2, 80, "", 10, "03:10:00"],
      [STAGE_UID_2, 2, 2, 2, "", 1, 50, "", 6, "03:10:10"],
    ],
  },
  "raceStageClassificationMountain.csv": {
    headers: [
      "Stage UID",
      "Stage",
      "Rank",
      "Previous Stage Ranking",
      "Delta",
      "Bib",
      "Points",
      "Delta Points",
      "Today",
    ],
    rows: [
      [STAGE_UID_1, 1, 1, "", "", 1, 20, "", ""],
      [STAGE_UID_1, 1, 2, "", "", 2, 10, "", ""],
      [STAGE_UID_2, 2, 1, 1, "", 2, 20, "", ""],
      [STAGE_UID_2, 2, 2, 2, "", 1, 10, "", ""],
    ],
  },
  "raceStageClassificationYouth.csv": {
    headers: [
      "Stage UID",
      "Stage",
      "Rank",
      "Previous Stage Ranking",
      "Delta",
      "Bib",
      "Time Wonlost",
    ],
    rows: [
      [STAGE_UID_1, 1, 1, "", "", 1, ""],
      [STAGE_UID_1, 1, 2, "", "", 2, ""],
      [STAGE_UID_2, 2, 1, 1, "", 1, ""],
      [STAGE_UID_2, 2, 2, 2, "", 2, ""],
    ],
  },
  "raceStageClassificationTeams.csv": {
    headers: [
      "Stage UID",
      "Stage",
      "Rank",
      "Previous Stage Ranking",
      "Delta",
      "Team",
      "Time",
      "Time Wonlost",
    ],
    rows: [
      [STAGE_UID_1, 1, 1, "", "", "team-one", "03:00:00", ""],
      [STAGE_UID_2, 2, 1, 1, "", "team-one", "06:00:00", ""],
    ],
  },
  "raceRiders.csv": {
    headers: ["Race UID", "Bib", "Rider Pcs Id", "Team Pcs Id"],
    rows: [
      [RACE_UID, 1, "rider-one", "team-one"],
      [RACE_UID, 2, "rider-two", "team-one"],
    ],
  },
  "riders.csv": {
    headers: ["Rider Pcs Id", "Surname", "First Names", "Nationality", "Flag"],
    rows: [
      ["rider-one", "ONE", "First", "GB", "gb"],
      ["rider-two", "TWO", "Second", "FR", "fr"],
    ],
  },
  "teams.csv": {
    headers: [
      "Year",
      "Team Pcs Id",
      "Name",
      "Classification",
      "Pcs Url",
      "Jersey Image Pcs Url",
      "Previous Pcs Id",
      "Next Pcs Id",
    ],
    rows: [
      [
        2026,
        "team-one",
        "Team One",
        "WT",
        "https://www.procyclingstats.com/team/team-one/2026",
        "https://www.procyclingstats.com/images/team-one.png",
        "",
        "",
      ],
    ],
  },
};

function escapeCsv(value) {
  const text = value === null || value === undefined ? "" : String(value);
  if (/[",\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function toCsv(headers, rows) {
  return `${[headers, ...rows].map((row) => row.map(escapeCsv).join(",")).join("\n")}\n`;
}

/**
 * Write the fixture set into a directory. A file can be omitted with `null`,
 * replaced with a raw string, or replaced with `{ headers, rows }`.
 *
 * @param {string} dir
 * @param {Record<string, null|string|{headers: string[], rows: unknown[][]}>} [overrides]
 * @returns {Promise<void>}
 */
export async function writeDataServiceFixtures(dir, overrides = {}) {
  await fs.mkdir(dir, { recursive: true });

  for (const [file, defaultFixture] of Object.entries(FIXTURES)) {
    const override = overrides[file];
    const filePath = path.join(dir, file);

    if (override === null) continue;

    if (typeof override === "string") {
      await fs.writeFile(filePath, override, "utf8");
      continue;
    }

    const fixture = override ?? defaultFixture;
    await fs.writeFile(
      filePath,
      toCsv(fixture.headers, fixture.rows),
      "utf8",
    );
  }
}
