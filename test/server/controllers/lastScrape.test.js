import { describe, expect, it } from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { statusOfLastScrape } from "../../../src/server/controllers/health/heartbeat.js";

const COMPLETED_HEARTBEAT = "last-scrape.txt";
const STARTED_HEARTBEAT = "last-scrape-started.txt";
const LAST_COMPLETED_HEARTBEAT = "last-scrape-completed.txt";
const THRESHOLD_MS = 60_000;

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

  it("reports the last successful completion time after a failed heartbeat", async () => {
    await withHeartbeatDir(async (dir) => {
      const completedAt = new Date(Date.now() - 30_000);
      await writeHeartbeat(
        dir,
        LAST_COMPLETED_HEARTBEAT,
        "completed",
        completedAt,
      );
      await writeHeartbeat(dir, COMPLETED_HEARTBEAT, "failed");

      const result = await readStatus(dir);

      expect(result.status).toBe("unhealthy");
      expect(result.lastRunAt).toBe(completedAt.toISOString());
    });
  });

  it("reports no last run time when a failed heartbeat has no recorded completion", async () => {
    await withHeartbeatDir(async (dir) => {
      await writeHeartbeat(dir, COMPLETED_HEARTBEAT, "failed");

      const result = await readStatus(dir);

      expect(result.status).toBe("unhealthy");
      expect(result.lastRunAt).toBeNull();
    });
  });
});
