import { logError } from "@utils/logging";
import { parseBool, parseNumber } from "@utils/sanity";
import { createHash } from "crypto";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "fs";
import { html_beautify } from "js-beautify";
import { join } from "path";

const CACHE_CONFIG = {
  enabled: parseBool(process.env.HTML_CACHE_ENABLED, true),
  baseDirectory: process.env.HTML_CACHE_DIR || "./data/html",
  beautify: parseBool(process.env.HTML_CACHE_BEAUTIFY, false),
  removeScripts: parseBool(process.env.HTML_CACHE_REMOVE_SCRIPTS, true),
  removeStyles: parseBool(process.env.HTML_CACHE_REMOVE_STYLES, false),
  removeComments: parseBool(process.env.HTML_CACHE_REMOVE_COMMENTS, false),
  // TTL in milliseconds (convert from minutes set in env)
  ttlLive: parseNumber(process.env.HTML_CACHE_TTL_LIVE, 30) * 60 * 1000, // Default: 30 min
  ttlFixed: parseNumber(process.env.HTML_CACHE_TTL_FIXED, 43200) * 60 * 1000, // Default: 30 days
};

/**
 * Beautify options for HTML output
 * @type {import('js-beautify').HTMLBeautifyOptions}
 */
const BEAUTIFY_OPTIONS = {
  indent_size: 2,
  indent_char: " ",
  max_preserve_newlines: 0,
  preserve_newlines: true,
  indent_inner_html: true,
  end_with_newline: true,
  wrap_line_length: 0,
  unformatted: ["code", "pre", "textarea"],
  content_unformatted: ["pre", "textarea"],
  indent_scripts: "keep",
};

/**
 * Calculates appropriate TTL based on race dates
 * - Before race starts: use ttlLive (changes possible)
 * - After race ends + grace period: use ttlFixed (data is finalized)
 *
 * @param {string|null} raceStartDate - The race start date (ISO format: "YYYY-MM-DD")
 * @param {string|null} raceEndDate - The race end date (ISO format: "YYYY-MM-DD")
 * @returns {number} TTL in milliseconds
 */
export function getCacheTtl(raceStartDate, raceEndDate) {
  const today = new Date();
  today.setHours(0, 0, 0, 0); // Normalize to midnight

  const gracePeriodDays = parseNumber(process.env.STAGE_GRACE_PERIOD, 1);

  if (raceEndDate) {
    const endDate = new Date(raceEndDate);
    endDate.setDate(endDate.getDate() + gracePeriodDays);

    // Race has ended + grace period passed -> use long TTL
    if (today > endDate) {
      return CACHE_CONFIG.ttlFixed;
    }
  } else if (raceStartDate) {
    const startDate = new Date(raceStartDate);

    // Race has started -> use long TTL (start list is fixed)
    if (today >= startDate) {
      return CACHE_CONFIG.ttlFixed;
    }
  }

  // Race hasn't started yet or still in grace period -> use short TTL
  return CACHE_CONFIG.ttlLive;
}

/**
 * Generates a cache key from a URL
 *
 * @param {string} url - The URL to generate a cache key for
 * @returns {string} A hash-based cache key
 */
export function generateCacheKey(url) {
  const hash = createHash("sha256").update(url).digest("hex");
  // Use first 16 chars of hash for readability, keep URL info for debugging
  const urlPart = url
    .replace(/^https?:\/\/www\./, "")
    .replace(/[^a-z0-9]/gi, "_")
    .substring(0, 50);
  return `${urlPart}_${hash.substring(0, 16)}`;
}

/**
 * Gets the file path for a cached HTML file
 *
 * @param {string} cacheKey - The cache key
 * @returns {string} The full file path
 */
function getCacheFilePath(cacheKey) {
  return join(CACHE_CONFIG.baseDirectory, `${cacheKey}.html`);
}

/**
 * Reads HTML content from cache
 *
 * @param {string} cacheKey - The cache key
 * @param {number} [ttl] - TTL in milliseconds. If provided, checks age and returns null if expired.
 *   Cache files without a timestamp (written before TTL support) are treated as expired when a TTL is requested.
 * @returns {string|null} The cached HTML content, or null if not found or expired
 */
export function readFromCache(cacheKey, ttl = null) {
  if (!CACHE_CONFIG.enabled) return null;
  const filePath = getCacheFilePath(cacheKey);

  if (!existsSync(filePath)) {
    return null;
  }

  try {
    const content = readFileSync(filePath, "utf-8");

    if (ttl !== null) {
      const match = content.match(/<!-- cache:(\d+) -->/);
      const cacheTime = match ? parseInt(match[1], 10) : NaN;
      // Without a usable timestamp the age is unknown; refresh legacy or
      // corrupt cache files rather than serving potentially stale results.
      if (!Number.isFinite(cacheTime) || Date.now() - cacheTime > ttl) {
        return null; // Cache expired
      }
    }

    // Remove timestamp comment before returning
    return content.replace(/<!-- cache:\d+ -->\n?/, "");
  } catch (error) {
    logError("HTML Cache", `Failed to read cache file ${filePath}`, error);
    return null;
  }
}

/**
 * Cleans HTML by removing script tags and optionally other elements
 *
 * @param {string} html - The HTML content to clean
 * @returns {string} Cleaned HTML content
 */
export function cleanHtml(html) {
  let cleaned = html;

  // Remove script tags (including inline scripts and external scripts)
  if (CACHE_CONFIG.removeScripts) {
    // Remove script tags with any attributes
    cleaned = cleaned.replace(
      /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>\n?/gi,
      "",
    );
    // Remove any remaining self-closing script tags
    cleaned = cleaned.replace(/<script[^>]*\/>/gi, "");
  }

  // Remove style tags (optional)
  if (CACHE_CONFIG.removeStyles) {
    cleaned = cleaned.replace(
      /<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi,
      "",
    );
  }

  // Remove HTML comments (optional)
  if (CACHE_CONFIG.removeComments) {
    cleaned = cleaned.replace(/<!--[\s\S]*?-->/g, "");
  }

  return CACHE_CONFIG.beautify
    ? html_beautify(cleaned, BEAUTIFY_OPTIONS)
    : cleaned;
}

/**
 * Removes a cached HTML file.
 *
 * @param {string} cacheKey - The cache key
 * @returns {boolean} True when a cache file was removed
 */
export function removeFromCache(cacheKey) {
  if (!CACHE_CONFIG.enabled) return false;
  const filePath = getCacheFilePath(cacheKey);
  if (!existsSync(filePath)) return false;

  try {
    unlinkSync(filePath);
    return true;
  } catch (error) {
    logError("HTML Cache", `Failed to remove cache file ${filePath}`, error);
    return false;
  }
}

/**
 * Writes HTML content to cache
 *
 * @param {string} cacheKey - The cache key
 * @param {string} html - The HTML content to cache
 * @returns {boolean} True if successfully written
 */
export function writeToCache(cacheKey, html) {
  if (!CACHE_CONFIG.enabled) return false;
  // Ensure cache directory exists
  try {
    mkdirSync(CACHE_CONFIG.baseDirectory, { recursive: true });
  } catch (error) {
    logError(
      "HTML Cache",
      `Failed to create cache directory ${CACHE_CONFIG.baseDirectory}:`,
      error,
    );
    return false;
  }

  const filePath = getCacheFilePath(cacheKey);

  try {
    const cleanedHtml = cleanHtml(html);
    // Add timestamp as HTML comment for TTL checking
    const htmlWithTimestamp = `<!-- cache:${Date.now()} -->\n${cleanedHtml}`;
    writeFileSync(filePath, htmlWithTimestamp, "utf-8");
    return true;
  } catch (error) {
    logError("HTML Cache", `Failed to write cache file ${filePath}`, error);
    return false;
  }
}
