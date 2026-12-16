import { afterAll, describe, expect, test } from "bun:test";
import fs from "fs";
import os from "os";
import path from "path";
import CSVdataModel from "../../src/models/dataModel_csv";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "csv-upsert-"));
const csvHeaders = ["Rank", "Rider", "Stage UID"];
const fieldTypes = { rank: "number" };

afterAll(() => {
  fs.rmSync(tempDir, { recursive: true, force: true });
});

/**
 * Creates a model backed by a seeded CSV file in the temporary test directory.
 * @param {string} name - Unique file name for this model.
 * @param {string[]} dataRows - CSV data rows to seed, without headers.
 * @param {string[]} [indexOn] - Index columns for the model.
 * @returns {CSVdataModel} A model whose CSV file contains the seeded rows.
 */
function createModel(name, dataRows, indexOn = ["stageUID"]) {
  const filePath = path.join(tempDir, `${name}.csv`);
  fs.writeFileSync(
    filePath,
    [csvHeaders.join(","), ...dataRows, ""].join("\n"),
    "utf8",
  );

  const model = new CSVdataModel(filePath, indexOn, fieldTypes);
  model.csvHeaders = csvHeaders;
  model.sortOrder = [["stageUID", "asc"]];
  return model;
}

describe("CSVdataModel.update()", () => {
  test("overwrites an existing index key, keeps unrelated rows and appends new keys", async () => {
    const model = createModel("upsert", [
      "3,Old Rider,s1",
      "1,Other Rider,s2",
    ]);

    await model.update(
      [
        { stageUID: "s1", rank: 1, rider: "Corrected Rider" },
        { stageUID: "s3", rank: 2, rider: "New Rider" },
      ],
      true,
    );

    const expected = [
      { rank: 1, rider: "Corrected Rider", stageUID: "s1" },
      { rank: 1, rider: "Other Rider", stageUID: "s2" },
      { rank: 2, rider: "New Rider", stageUID: "s3" },
    ];
    expect(model.rows).toEqual(expected);

    const keys = model.rows.map((row) => row.stageUID);
    expect(new Set(keys).size).toBe(keys.length);

    expect(await model.read()).toEqual(expected);
  });

  test("keeps the last of several incoming rows sharing an index key", async () => {
    const model = createModel("duplicate-updates", ["1,Old Rider,s1"]);

    await model.update(
      [
        { stageUID: "s1", rank: 2, rider: "First Correction" },
        { stageUID: "s1", rank: 3, rider: "Final Correction" },
        { stageUID: "s2", rank: 4, rider: "Other Rider" },
      ],
      true,
    );

    expect(model.rows).toEqual([
      { rank: 3, rider: "Final Correction", stageUID: "s1" },
      { rank: 4, rider: "Other Rider", stageUID: "s2" },
    ]);
  });

  test("uses every configured index column to identify a row", async () => {
    const model = createModel(
      "composite-key",
      ["1,Old Rider,s1", "2,Other Rider,s1"],
      ["stageUID", "rank"],
    );

    await model.update(
      [
        { stageUID: "s1", rank: 1, rider: "Corrected Rider" },
        { stageUID: "s1", rank: 3, rider: "New Rider" },
      ],
      true,
    );

    expect(model.rows).toEqual([
      { rank: 1, rider: "Corrected Rider", stageUID: "s1" },
      { rank: 2, rider: "Other Rider", stageUID: "s1" },
      { rank: 3, rider: "New Rider", stageUID: "s1" },
    ]);
  });

  test("still rejects updates without all index keys", async () => {
    const model = createModel("validation", ["1,Old Rider,s1"]);

    await model.update(
      [
        { stageUID: "s2", rank: 2, rider: "Valid Rider" },
        { rank: 3, rider: "Missing Index" },
      ],
      true,
    );

    expect(model.rows).toEqual([
      { rank: 1, rider: "Old Rider", stageUID: "s1" },
      { rank: 2, rider: "Valid Rider", stageUID: "s2" },
    ]);
  });
});
