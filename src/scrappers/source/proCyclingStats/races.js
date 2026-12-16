import { generateId } from "@cycling/idGenerator";
import { logError, logOut } from "@utils/logging";
import { formatDate } from "@utils/string";
import { buildUrl, urlSections } from "@utils/url";
import { htmlDOM } from "@scrappers/html/domParser";
import { getCacheTtl } from "@scrappers/html";
import { fetchHtmlWithCache, HttpForbiddenError } from "@scrappers/html/fetch";
import { CONFIG } from "@scrappers/html/config";
import { sleep } from "@utils/utils";

/**
 * @typedef {import('@models/races/races').Races} Races
 */

/**
 * @typedef {Object} RaceRecord - Race record from ProCyclingStats
 * @property {string} raceUID - The unique identifier of the race
 * @property {number} year - The year of the race
 * @property {string} startDate - The start date of the race
 * @property {string} endDate - The end date of the race
 * @property {string} raceClass - The class of the race
 * @property {string} raceName - The name of the race
 * @property {string} racePcsUrl - The URL of the race on ProCyclingStats
 * @property {string} racePcsID - The ID of the race on ProCyclingStats
 */

/**
 * Collects World Tour races for a given year
 * @param {Races} races - The Races collection to update
 * @param {number} year - The year of the races to collect
 */
export async function collectWorldTourRaces(races, year) {
  const filter = {
    year: year,
    circuit: 1,
    class: "2.UWT",
    filter: "Filter",
    p: "uci",
    s: "year-calendar",
  };
  const url = buildUrl("https://www.procyclingstats.com/races.php", filter);
  const cachePattern = `pcs-races-${filter.year}-${filter.class.replace(/\./g, "_")}`;

  const tableRows = await scrapeRaces(url, cachePattern, filter.year);
  if (!tableRows || tableRows.length == 0) {
    logError("Scrape PCS - Races", `No races found for year ${year} -> ${url}`);
    return;
  }

  logOut("Scrape PCS - Races", `Collected World Tour Races:`);
  for (const row of tableRows) {
    logOut(
      "Scrape PCS - Races",
      `  ${row.raceClass}\t${row.startDate} - ${row.endDate} \t${row.raceName}`,
    );
  }
  try {
    await races.update(tableRows);
  } catch (error) {
    logError("Scrape PCS - Races", "Failed to update races", error);
  }
}

/**
 * Extracts the race ID and year from a race URL.
 *
 * This function cleans up the given race URL (removes `/gc` suffix if present),
 * then parses it with a URL section extractor (by default {@link urlSections}).
 * It looks specifically for sections labeled as `"_race"`, `"racePcsID"`, and `"year"`.
 *
 * @param {string} url - The full race URL to parse.
 * @param {(urlString: string, sectionLabels: string[]) => Record<string, string>|null} [urlParser=urlSections] -
 *   A parser function (like {@link urlSections}) that maps parts of the pathname
 *   to provided labels. Defaults to {@link urlSections}.
 *
 * @returns {{ racePcsID: string, year: number } | null}
 *   An object containing the extracted `racePcsID` and `year` if successful,
 *   or `null` if parsing fails or required parts are missing.
 *
 * @example
 * // Given a URL such as:
 * const url = "https://www.procyclingstats.com/race/tour-down-under/2024/gc";
 * const raceInfo = extractFromUrlRaceId(url);
 * // raceInfo => { racePcsID: "tour-down-under", year: "2024" }
 */
function extractFromUrlRaceId(url, urlParser = urlSections) {
  const cleanUrl = url.replace(/\/gc$/, "");
  const sections = urlParser(cleanUrl, ["_race", "racePcsID", "year"]);

  if (!sections || !sections.racePcsID || !sections.year) return null;
  return { racePcsID: String(sections.racePcsID), year: Number(sections.year) };
}

/**
 * Extracts raw race data from table row elements
 * @param {Array<Element>} tableRows - Array of table row elements
 * @param {number} year - The year of the races
 * @returns {Array<RaceRecord>} Array of raw race records
 */
export function extractRawRaceData(tableRows, year) {
  return tableRows
    .map((tr) => {
      const tds = tr.querySelectorAll("td");
      if (tds.length < 5) return null;

      const dateText = tds[0].textContent?.trim();
      const raceLink = tds[2].querySelector("a");

      if (!dateText || !raceLink) return null;

      const raceClass = tds[4].textContent?.trim();
      const [startDateText, endDateText] = dateText.split(/\s*[-–—]\s*/);

      const raceName = raceLink.textContent?.trim();
      const racePcsUrl = raceLink.href;

      // Validate required fields
      if (!startDateText || !raceClass || !raceName || !racePcsUrl) return null;

      return {
        raceUID: "",
        year,
        startDate: startDateText,
        endDate: endDateText || startDateText,
        raceClass,
        raceName,
        racePcsUrl,
        racePcsID: "",
      };
    })
    .filter((record) => record !== null);
}

/**
 * Cleans and normalizes a race record
 * @param {RaceRecord} record - The raw race record to clean
 * @param {Function} dateFormatter - Function to format dates
 * @param {Function} urlParser - Function to parse URL sections
 * @param {Function} idGenerator - Function to generate race IDs
 * @returns {RaceRecord|null} The cleaned race record or null if invalid
 */
function cleanRaceRecord(
  record,
  dateFormatter = formatDate,
  urlParser = extractFromUrlRaceId,
  idGenerator = generateId.race,
) {
  if (!record || !record.racePcsUrl || !record.year) return null;

  const racePcsUrl = record.racePcsUrl.replace(/\/gc$/, "");
  const { racePcsID, year } = urlParser(racePcsUrl);
  const raceUID = idGenerator(racePcsID, year);

  if (!raceUID) return null;

  return {
    ...record,
    raceUID,
    startDate: dateFormatter(record.year, record.startDate, "."),
    endDate: dateFormatter(record.year, record.endDate, "."),
    racePcsID,
    racePcsUrl,
  };
}

/**
 * Scrapes race data from HTML content (testable version)
 * @param {string} htmlContent - The HTML content to parse
 * @param {number} year - The year of the races being scraped
 * @returns {Array<RaceRecord>} Array of cleaned race records
 * @throws {Error} When the races table is missing or the HTML cannot be parsed
 */
export function extractRacesFromHtml(htmlContent, year) {
  try {
    const page = htmlDOM(htmlContent);
    const tableRows = Array.from(
      page.querySelectorAll(".content table tbody tr"),
    );
    if (tableRows.length === 0) {
      throw new Error("No races table found on the calendar page");
    }
    const rawData = extractRawRaceData(tableRows, year);
    return processRaceRecords(rawData);
  } catch (exception) {
    logError("Scrape PCS - Races", "Failed to parse HTML", exception);
    throw exception;
  }
}

/**
 * Processes an array of raw race records and returns cleaned records
 * @param {Array<RaceRecord>} rawRecords - Array of raw race records
 * @param {Function} dateFormatter - Function to format dates
 * @param {Function} urlParser - Function to parse URL sections
 * @param {Function} idGenerator - Function to generate race IDs
 * @returns {Array<RaceRecord>} Array of cleaned race records
 */
function processRaceRecords(
  rawRecords,
  dateFormatter = formatDate,
  urlParser = extractFromUrlRaceId,
  idGenerator = generateId.race,
) {
  if (!rawRecords || rawRecords.length === 0) return [];
  return rawRecords
    .map((record) =>
      cleanRaceRecord(record, dateFormatter, urlParser, idGenerator),
    )
    .filter((record) => record !== null);
}

/**
 * Scrapes race data from a cycling results page
 * @param {string} url - The URL to scrape
 * @param {string} cachePattern - The pattern to use for caching
 * @param {number} year - The year of the races being scraped
 * @returns {Promise<Array<RaceRecord>>} Array of cleaned race records
 * @throws {Error} When fetching or parsing the calendar fails
 */
export async function scrapeRaces(url, cachePattern, year) {
  // The calendar changes during the season; only treat past seasons as fixed.
  const ttl = getCacheTtl(`${year}-01-01`, `${year}-12-31`);
  try {
    const htmlContent = await fetchHtmlWithCache(url, { cachePattern, ttl });
    if (!htmlContent.fromCache) {
      await sleep(CONFIG.wait);
    }

    if (
      !htmlContent ||
      typeof htmlContent.html !== "string" ||
      htmlContent.html.trim() === ""
    ) {
      logError("Scrape PCS - Races", "Empty or invalid HTML response", null, {
        url,
      });
      throw new Error(`Empty or invalid HTML response for ${url}`);
    }
    return extractRacesFromHtml(htmlContent.html, year);
  } catch (exception) {
    if (exception instanceof HttpForbiddenError) {
      logError(
        "Scrape PCS - Races",
        `PCS refused the request (HTTP 403) for '${url}' - races were not updated`,
        exception,
      );
    } else {
      logError("Scrape PCS - Races", "Failed to scrape races ", exception, {
        url,
      });
    }
    throw exception;
  }
}
