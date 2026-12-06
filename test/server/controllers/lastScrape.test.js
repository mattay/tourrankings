import { beforeAll, describe, expect, it, mock } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

let statusOfLastScrape;

const COMPLETED_HEARTBEAT = "last-scrape.txt";
const STARTED_HEARTBEAT = "last-scrape-started.txt";
const THRESHOLD_MS = 60_000;

beforeAll(async () => {
  // Other test files mock the health controller's module. Restore the real
  // modules before importing the implementation under test.
  mock.restore();
  ({ statusOfLastScrape } = await import(
    "../../../src/server/controllers/health/last-scrape.js"
  ));
});

async function withHeartbeatDir(run) {
  const dir = await fs.mkdtemp(
    path.join(os.tmpdir(), "tourrankings-heartbeat-"),
  );

  try {
    await run(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function writeHeartbeat(dir, file, label, when = new Date()) {
  await fs.writeFile(
    path.join(dir, file),
    `${when.toISOString()} ${label}\n`,
  );
}

function readStatus(dir) {
  return statusOfLastScrape({ logDir: dir, thresholdMs: THRESHOLD_MS });
}

describe("statusOfLastScrape", () => {
  it("reports healthy for a recent completed heartbeat", async () => {
    await withHeartbeatDir(async (dir) => {
      await writeHeartbeat(dir, COMPLETED_HEARTBEAT, "completed");

      const result = await readStatus(dir);

      expect(result.status).toBe("healthy");
      expect(result.lastRunAt).not.toBeNull();
    });
  });

  it("reports unhealthy for a stale completed heartbeat", async () => {
    await withHeartbeatDir(async (dir) => {
      await writeHeartbeat(
        dir,
        COMPLETED_HEARTBEAT,
        "completed",
        new Date(Date.now() - 120_000),
      );

      const result = await readStatus(dir);

      expect(result.status).toBe("unhealthy");
    });
  });

  it("does not treat a started marker as a completed scrape", async () => {
    await withHeartbeatDir(async (dir) => {
      await writeHeartbeat(dir, COMPLETED_HEARTBEAT, "started");

      const result = await readStatus(dir);

      expect(result.status).toBe("unhealthy");
    });
  });

  it("does not let a new started marker refresh an old completion", async () => {
    await withHeartbeatDir(async (dir) => {
      await writeHeartbeat(
        dir,
        COMPLETED_HEARTBEAT,
        "completed",
        new Date(Date.now() - 120_000),
      );
      await writeHeartbeat(dir, STARTED_HEARTBEAT, "started", new Date());

      const result = await readStatus(dir);

      expect(result.status).toBe("unhealthy");
    });
  });

  it("reports an error when the completion heartbeat is missing", async () => {
    await withHeartbeatDir(async (dir) => {
      await writeHeartbeat(dir, STARTED_HEARTBEAT, "started");

      const result = await readStatus(dir);

      expect(result.status).toBe("error");
      expect(result.lastRunAt).toBeNull();
    });
  });

  it("reports an error for a malformed timestamp", async () => {
    await withHeartbeatDir(async (dir) => {
      await fs.writeFile(
        path.join(dir, COMPLETED_HEARTBEAT),
        "not-a-date completed\n",
      );

      const result = await readStatus(dir);

      expect(result.status).toBe("error");
      expect(result.lastRunAt).toBeNull();
    });
  });
});
