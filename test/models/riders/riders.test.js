import { afterAll, describe, expect, test } from "bun:test";
import fs from "fs";
import os from "os";
import path from "path";
import { Riders } from "../../../src/models/riders";

process.env.DATA_DIR ||= "./data/csv/";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "riders-upsert-"));
const headers = [
  "Rider Pcs Id",
  "Surname",
  "First Names",
  "Nationality",
  "Date of Birth",
  "Flag",
];

afterAll(() => {
  fs.rmSync(tempDir, { recursive: true, force: true });
});

/**
 * Creates a Riders model backed by a seeded CSV file in the temporary directory.
 * @param {string} name - Unique file name for this model.
 * @param {string[]} dataRows - CSV data rows to seed, without headers.
 * @returns {Riders} A Riders model whose CSV file contains the seeded rows.
 */
function createRiders(name, dataRows) {
  const filePath = path.join(tempDir, `${name}.csv`);
  fs.writeFileSync(
    filePath,
    [headers.join(","), ...dataRows, ""].join("\n"),
    "utf8",
  );
  const model = new Riders();
  model.filePath = filePath;
  model.csvHeaders = headers;
  return model;
}

describe("Riders.update()", () => {
  test("preserves enriched fields when incoming values are empty and overwrites when non-empty", async () => {
    const model = createRiders("enrichment", [
      "r1,Alpha,Ann,AU,1990-01-01,AUS",
      "r2,Beta,Ben,GB,1991-02-02,GBR",
      "r3,Gamma,Gia,NL,1992-03-03,NED",
    ]);

    await model.update(
      [
        {
          riderPcsId: "r1",
          surname: "Alpha",
          firstNames: "Ann",
          nationality: "",
          dateOfBirth: "",
          flag: "AUS",
        },
        {
          riderPcsId: "r2",
          surname: "Beta",
          firstNames: "Ben",
          nationality: "FR",
          dateOfBirth: "1992-02-02",
          flag: "FRA",
        },
        {
          riderPcsId: "r4",
          surname: "Delta",
          firstNames: "Dee",
          nationality: "DE",
          dateOfBirth: "1993-04-04",
          flag: "GER",
        },
      ],
      true,
    );

    const expected = [
      {
        riderPcsId: "r1",
        surname: "Alpha",
        firstNames: "Ann",
        nationality: "AU",
        dateOfBirth: "1990-01-01",
        flag: "AUS",
      },
      {
        riderPcsId: "r2",
        surname: "Beta",
        firstNames: "Ben",
        nationality: "FR",
        dateOfBirth: "1992-02-02",
        flag: "FRA",
      },
      {
        riderPcsId: "r4",
        surname: "Delta",
        firstNames: "Dee",
        nationality: "DE",
        dateOfBirth: "1993-04-04",
        flag: "GER",
      },
      {
        riderPcsId: "r3",
        surname: "Gamma",
        firstNames: "Gia",
        nationality: "NL",
        dateOfBirth: "1992-03-03",
        flag: "NED",
      },
    ];
    expect(model.rows).toEqual(expected);
    expect(await model.read()).toEqual(expected);
  });
});
