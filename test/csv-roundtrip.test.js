import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import CSVdataModel from "../src/models/dataModel_csv";

test("CSV writer preserves punctuation and line breaks in team names", async () => {
  const dir = mkdtempSync(join(tmpdir(), "teams-"));
  try {
    const file = join(dir, "teams.csv");
    const model = new CSVdataModel(file, ["id"]);
    model.csvHeaders = ["id", "team"];
    const rows = [
      { id: "A", team: "Red, East" },
      { id: "B", team: 'Blue "West"' },
      { id: "C", team: "Green\nSouth" },
    ];
    model.rows = [...rows];
    await model.write();
    if (process.env.CHECK_ROWFOX === "1") {
      const expected = join(dir, "expected.csv");
      writeFileSync(
        expected,
        'id,team\nA,"Red, East"\nB,"Blue ""West"""\nC,"Green\nSouth"\n',
      );
      execFileSync("python3", [
        "-m",
        "rowfox",
        "gate",
        "--key",
        "id",
        expected,
        file,
      ]);
    }
    expect(await model.read()).toEqual(rows);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
