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
 * @param {string[]} [headers] - CSV headers for the model.
 * @returns {CSVdataModel} A model whose CSV file contains the seeded rows.
 */
function createModel(
  name,
  dataRows,
  indexOn = ["stageUID"],
  headers = csvHeaders,
) {
  const filePath = path.join(tempDir, `${name}.csv`);
  fs.writeFileSync(
    filePath,
    [headers.join(","), ...dataRows, ""].join("\n"),
    "utf8",
  );

  const model = new CSVdataModel(filePath, indexOn, fieldTypes);
  model.csvHeaders = headers;
  model.sortOrder = [["stageUID", "asc"]];
  return model;
}

const riderHeaders = ["Rider", "Nationality", "Stage UID"];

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
  test("keeps distinct composite keys that collide under delimiter join", async () => {
    const model = createModel(
      "delimiter-collision",
      ["1,A|B,s1", "2,A,B|s1"],
      ["rider", "stageUID"],
    );

    // (rider="A|B", stageUID="s1") and (rider="A", stageUID="B|s1") both
    // joined to "A|B|s1" under the old key builder. Both rows must remain.
    await model.update(
      [
        { rider: "A|B", stageUID: "s1", rank: 10 },
        { rider: "A", stageUID: "B|s1", rank: 20 },
      ],
      true,
    );

    expect(model.rows).toHaveLength(2);
    expect(model.rows).toEqual(
      expect.arrayContaining([
        { rider: "A|B", stageUID: "s1", rank: 10 },
        { rider: "A", stageUID: "B|s1", rank: 20 },
      ]),
    );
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

  test("clears a stored rank when an incoming result has an empty rank", async () => {
    const model = createModel("result-correction", [
      "1,Rider A,s1",
      "2,Rider B,s2",
    ]);

    await model.update(
      [
        { stageUID: "s1", rank: "", rider: "Rider A" },
        { stageUID: "s3", rank: 3, rider: "New Rider" },
      ],
      true,
    );

    expect(model.rows).toEqual([
      { rank: "", rider: "Rider A", stageUID: "s1" },
      { rank: 2, rider: "Rider B", stageUID: "s2" },
      { rank: 3, rider: "New Rider", stageUID: "s3" },
    ]);
    expect(await model.read()).toEqual([
      { rank: null, rider: "Rider A", stageUID: "s1" },
      { rank: 2, rider: "Rider B", stageUID: "s2" },
      { rank: 3, rider: "New Rider", stageUID: "s3" },
    ]);
  });

  test("clears stored values for empty incoming fields by default, overwrites non-empty ones and appends new keys", async () => {
    const model = createModel(
      "merge-empty",
      ["Rider A,X,s1", "Rider B,Z,s2", "Rider C,W,s3"],
      ["stageUID"],
      riderHeaders,
    );

    await model.update(
      [
        { stageUID: "s1", rider: "Rider A", nationality: "" },
        { stageUID: "s2", rider: "Rider B", nationality: "Y" },
        { stageUID: "s4", rider: "Rider D", nationality: "V" },
      ],
      true,
    );

    const expected = [
      { rider: "Rider A", nationality: "", stageUID: "s1" },
      { rider: "Rider B", nationality: "Y", stageUID: "s2" },
      { rider: "Rider C", nationality: "W", stageUID: "s3" },
      { rider: "Rider D", nationality: "V", stageUID: "s4" },
    ];
    expect(model.rows).toEqual(expected);
    expect(await model.read()).toEqual(expected);
  });

  test("preserves declared fields when incoming values are empty", async () => {
    const model = createModel(
      "preserve-declared",
      ["Rider A,X,s1", "Rider B,Z,s2", "Rider C,W,s3"],
      ["stageUID"],
      riderHeaders,
    );
    model.preserveEmptyFields = ["nationality"];

    await model.update(
      [
        { stageUID: "s1", rider: "Rider A", nationality: "" },
        { stageUID: "s2", rider: "Rider B", nationality: "Y" },
        { stageUID: "s4", rider: "Rider D", nationality: "V" },
      ],
      true,
    );

    const expected = [
      { rider: "Rider A", nationality: "X", stageUID: "s1" },
      { rider: "Rider B", nationality: "Y", stageUID: "s2" },
      { rider: "Rider C", nationality: "W", stageUID: "s3" },
      { rider: "Rider D", nationality: "V", stageUID: "s4" },
    ];
    expect(model.rows).toEqual(expected);
    expect(await model.read()).toEqual(expected);
  });

  test("leaves the existing CSV intact when the atomic replace fails", async () => {
    const model = createModel("atomic-write", ["1,Original Rider,s1"], [
      "stageUID",
    ]);
    await model.read();
    const originalRename = fs.renameSync;
    fs.renameSync = () => {
      throw new Error("rename failed");
    };

    try {
      let failure;
      try {
        await model.update(
          [{ stageUID: "s1", rank: 2, rider: "Updated Rider" }],
          true,
        );
      } catch (error) {
        failure = error;
      }

      expect(failure?.message).toBe("rename failed");
      expect(fs.readFileSync(model.filePath, "utf8")).toBe(
        "Rank,Rider,Stage UID\n1,Original Rider,s1\n",
      );
      expect(fs.existsSync(`${model.filePath}.tmp`)).toBe(false);
    } finally {
      fs.renameSync = originalRename;
    }
  });

  test("treats null and undefined incoming fields as empty values that overwrite stored values", async () => {
    const model = createModel(
      "merge-nullish",
      ["Rider A,X,s1", "Rider B,Z,s2"],
      ["stageUID"],
      riderHeaders,
    );

    await model.update(
      [{ stageUID: "s1", rider: null, nationality: undefined }],
      true,
    );

    expect(model.rows[0].rider).toBeNull();
    expect(model.rows[0].nationality).toBeUndefined();
    expect(Object.hasOwn(model.rows[0], "nationality")).toBe(true);
    expect(model.rows[1]).toEqual({
      rider: "Rider B",
      nationality: "Z",
      stageUID: "s2",
    });
    expect(await model.read()).toEqual([
      { rider: "", nationality: "", stageUID: "s1" },
      { rider: "Rider B", nationality: "Z", stageUID: "s2" },
    ]);
  });
});

describe("team jersey upsert", () => {
  test("rewritten team row stores the scraped jersey under jerseyImagePcsUrl", async () => {
    const model = createModel(
      "team-jersey",
      ["2026,t1,Team A,WT,url,old-jersey.png,p1,n1"],
      ["teamPcsId"],
      [
        "Year",
        "Team Pcs Id",
        "Name",
        "Classification",
        "Pcs Url",
        "Jersey Image Pcs Url",
        "Previous Pcs Id",
        "Next Pcs Id",
      ],
    );

    // Mirrors updateRace: the scraped jerseyImageUrl is persisted as
    // jerseyImagePcsUrl, and metadata the scraper does not own stays intact.
    await model.update(
      [
        {
          year: 2026,
          teamPcsId: "t1",
          name: "Team A",
          classification: "WT",
          pcsUrl: "url2",
          jerseyImagePcsUrl: "new-jersey.png",
        },
      ],
      true,
    );

    expect(model.rows).toEqual([
      {
        year: 2026,
        teamPcsId: "t1",
        name: "Team A",
        classification: "WT",
        pcsUrl: "url2",
        jerseyImagePcsUrl: "new-jersey.png",
        previousPcsId: "p1",
        nextPcsId: "n1",
      },
    ]);
  });
});
