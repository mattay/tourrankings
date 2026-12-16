import { generateCacheKey, readFromCache, writeToCache } from "./cache";
import { CONFIG } from "./config";

/**
 * Raised when a host refuses a request with HTTP 403.
 * Kept distinct from generic fetch errors so callers can surface a clear
 * failure instead of treating the page as empty or successful.
 */
export class HttpForbiddenError extends Error {
  /**
   * @param {string} url - The URL that was refused
   */
  constructor(url) {
    super(`HTTP 403 (Forbidden) while fetching ${url}`);
    this.name = "HttpForbiddenError";
    this.status = 403;
    this.url = url;
  }
}

/**
 * @typedef {Object} FetchOptions
 * @property {number} [timeout] - Timeout in milliseconds for the fetch request
 * @property {Record<string,string>} [headers] - Headers to include in the fetch request
 */

/**
 * @typedef {Object} CacheOptions
 * @property {String} [cachePattern] - URL pattern for cache key generation
 * @property {number} [ttl] - TTL in milliseconds. Passed to readFromCache() for expiration check
 * @property {boolean} [forceRefresh] - Skip the cache read and fetch fresh HTML (the fresh response is still written to cache)
 */

/**
 * Fetches HTML content using native fetch (for SSR pages)
 * @param {string} url - The URL to fetch
 * @param {FetchOptions} [options] - Options for the fetch request
 * @returns {Promise<string>} The HTML content of the page
 */
export async function fetchHtml(url, options = {}) {
  const { timeout = CONFIG.timeout, headers = {} } = options;
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeout);

  try {
    const response = await fetch(url, {
      headers: { ...CONFIG.headers, ...headers },
      signal: controller.signal,
    });

    // A 403 is a refusal (e.g. PCS anti-bot); retrying immediately would not
    // help and risks further blocking, so surface it as a distinct failure.
    if (response.status === 403) {
      throw new HttpForbiddenError(url);
    }
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} while fetching ${url}`);
    }
    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("text/html")) {
      throw new Error(`Unexpected content-type "${contentType}" for ${url}`);
    }

    return response.text();
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new Error(
        `Timeout of ${timeout}ms exceeded while fetching ${url}`,
        { cause: error },
      );
    }
    if (error instanceof HttpForbiddenError) {
      throw error;
    }
    throw new Error(`fetchHtml failed for ${url}: ${error?.message ?? error}`, {
      cause: error,
    });
  } finally {
    clearTimeout(id);
  }
}

/**
 * Fetches HTML content with caching support
 *
 * @param {string} url - The URL to fetch
 * @param {FetchOptions & CacheOptions} [options] - Options for fetch and caching
 * @returns {Promise<{html: string, fromCache: boolean, cacheKey: string}>} Result containing HTML and cache status
 *
 * @example
 * // Fetch with caching enabled
 * const result = await fetchHtmlWithCache(
 *   'https://www.procyclingstats.com/race/tour-de-france/2024',
 *   {
 *     cachePattern: 'pcs-race-tour-de-france-2024',
 *     ttl: 30 * 60 * 1000, // 30 minutes
 *     timeout: 10000
 *   }
 * );
 *
 * // Bypass a cached page entirely and always fetch fresh HTML
 * await fetchHtmlWithCache(url, { forceRefresh: true });
 */
export async function fetchHtmlWithCache(url, options = {}) {
  const { cachePattern, ttl, forceRefresh = false, ...fetchOptions } = options;

  const cacheKey = generateCacheKey(cachePattern || url);
  const cachedHtml = forceRefresh ? null : readFromCache(cacheKey, ttl);

  if (cachedHtml) {
    return { html: cachedHtml, fromCache: true, cacheKey };
  }

  const html = await fetchHtml(url, fetchOptions);

  if (html) {
    writeToCache(cacheKey, html);
  }

  return { html, fromCache: false, cacheKey };
}
