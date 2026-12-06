import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
  mock,
} from "bun:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

mock.module("@utils/logging", () => ({
  logOut: jest.fn(),
  logError: jest.fn(),
}));

let statusOfLastScrape;
let tempDir;
let originalLogDir;
let originalThreshold;

const COMPLETED_HEARTBEAT = "last-scrape.txt";
const STARTED_HEARTBEAT = "last-scrape-started.txt";

async function writeHeartbeat(file, label, when = new Date()) {
  await fs.writeFile(
    path.join(tempDir, file),
    `${when.toISOString()} ${label}\n`,
  );
}

beforeAll(async () => {
  ({ statusOfLastScrape } = await import(
    "@server/controllers/health/last-scrape"
  ));
});

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "tourrankings-heartbeat-"));
  originalLogDir = process.env.LOG_DIR;
  originalThreshold = process.env.SCRAPER_HEARTBEAT_THRESHOLD_MS;
  process.env.LOG_DIR = tempDir;
  process.env.SCRAPER_HEARTBEAT_THRESHOLD_MS = "60000";
});

afterEach(async () => {
  if (originalLogDir === undefined) delete process.env.LOG_DIR;
  else process.env.LOG_DIR = originalLogDir;

  if (originalThreshold === undefined) {
    delete process.env.SCRAPER_HEARTBEAT_THRESHOLD_MS;
  } else {
    process.env.SCRAPER_HEARTBEAT_THRESHOLD_MS = originalThreshold;
  }

  await fs.rm(tempDir, { recursive: true, force: true });
});

describe("statusOfLastScrape", () => {
  it("reports healthy for a recent completed heartbeat", async () => {
    await writeHeartbeat(COMPLETED_HEARTBEAT, "completed");

    const result = await statusOfLastScrape();

    expect(result.status).toBe("healthy");
    expect(result.lastRunAt).not.toBeNull();
  });

  it("reports unhealthy for a stale completed heartbeat", async () => {
    await writeHeartbeat(
      COMPLETED_HEARTBEAT,
      "completed",
      new Date(Date.now() - 120_000),
    );

    const result = await statusOfLastScrape();

    expect(result.status).toBe("unhealthy");
  });

  it("does not treat a started marker as a completed scrape", async () => {
    await writeHeartbeat(COMPLETED_HEARTBEAT, "started");

    const result = await statusOfLastScrape();

    expect(result.status).toBe("unhealthy");
  });

  it("does not let a new started marker refresh an old completion", async () => {
    await writeHeartbeat(
      COMPLETED_HEARTBEAT,
      "completed",
      new Date(Date.now() - 120_000),
    );
    await writeHeartbeat(STARTED_HEARTBEAT, "started", new Date());

    const result = await statusOfLastScrape();

    expect(result.status).toBe("unhealthy");
  });

  it("reports an error when the completion heartbeat is missing", async () => {
    await writeHeartbeat(STARTED_HEARTBEAT, "started");

    const result = await statusOfLastScrape();

    expect(result.status).toBe("error");
    expect(result.lastRunAt).toBeNull();
  });

  it("reports an error for a malformed timestamp", async () => {
    await fs.writeFile(
      path.join(tempDir, COMPLETED_HEARTBEAT),
      "not-a-date completed\n",
    );

    const result = await statusOfLastScrape();

    expect(result.status).toBe("error");
    expect(result.lastRunAt).toBeNull();
  });
});
