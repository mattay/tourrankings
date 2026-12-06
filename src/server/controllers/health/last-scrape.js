import fs from "fs/promises";
import path from "path";
import { logError } from "@utils/logging";

/**
 * @typedef {"healthy" | "unhealthy" | "error"} LastScrapeCheckStatus
 */

/**
 * @typedef {Object} LastScrapeCheckResult
 * @property {LastScrapeCheckStatus} status
 * @property {string|null} lastRunAt - ISO timestamp of the last scrape, or null
 */

const DEFAULT_THRESHOLD_MS = 2 * 60 * 60 * 1000; // 2 hours

/**
 * Checks whether the scraper cron has completed recently by reading its
 * completion heartbeat. The scraper writes "started" to a separate file, so a
 * run that dies before completion cannot refresh this timestamp.
 *
 * @param {Object} [options]
 * @param {string} [options.logDir] - Override the heartbeat directory (tests).
 * @param {number} [options.thresholdMs] - Override the freshness threshold (tests).
 * @returns {Promise<LastScrapeCheckResult>}
 *   - `"healthy"`   — a completed heartbeat exists and is within the threshold
 *   - `"unhealthy"` — the heartbeat is stale, or does not record completion
 *   - `"error"`     — the heartbeat is missing or unreadable
 */
export async function statusOfLastScrape(options = {}) {
  const logDir =
    options.logDir ?? process.env.LOG_DIR ?? "/tourRanking/data/logs";
  const heartbeatPath = path.join(logDir, "last-scrape.txt");

  try {
    const content = await fs.readFile(heartbeatPath, "utf8");
    const firstLine = content.split("\n")[0];
    const [timestamp, label] = firstLine.trim().split(/\s+/);
    const lastRunAt = new Date(timestamp);

    if (isNaN(lastRunAt.getTime())) {
      return { status: "error", lastRunAt: null };
    }

    if (label !== "completed") {
      return { status: "unhealthy", lastRunAt: lastRunAt.toISOString() };
    }

    const ageMs = Date.now() - lastRunAt.getTime();
    const thresholdMs =
      options.thresholdMs ??
      (parseInt(process.env.SCRAPER_HEARTBEAT_THRESHOLD_MS, 10) ||
        DEFAULT_THRESHOLD_MS);
    const status = ageMs <= thresholdMs ? "healthy" : "unhealthy";

    return { status, lastRunAt: lastRunAt.toISOString() };
  } catch (error) {
    if (error.code === "ENOENT") {
      return { status: "error", lastRunAt: null };
    }
    logError("Health", "Last scrape check failed", error);
    return { status: "error", lastRunAt: null };
  }
}
