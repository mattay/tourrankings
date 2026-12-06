import {
  Races,
  RaceStages,
  RaceStageResults,
  Teams,
  Riders,
  RaceRiders,
  ClassificationGeneral,
  ClassificationMountains,
  ClassificationPoints,
  ClassificationTeam,
  ClassificationYouth,
} from "../../models";
import { logError, logOut } from "@utils/logging";
import { watch, existsSync, mkdirSync, statSync, lstatSync } from "fs";
/**
 * Classes
 * @typedef {import('../../models/@types/races').RaceModel} RaceData
 * @typedef {import('../../models/@types/races').RaceStageModel} RaceStageData
 * @typedef {import('@models/@types/races').RaceStageResultModel} RaceStageResultData
 * @typedef {import('@models/@types/races').RaceRiderModel} RaceRiderData
 * @typedef {import('@models/@types/teams').TeamModel} TeamData
 * @typedef {import('@models/@types/riders').RiderModel} RiderData
 * @typedef {import('@models/@types/classifications').ClassificationPointModel} ClassificationPointsData
 * @typedef {import('@models/@types/classifications').ClassificationMountainsModel} ClassificationMountainData
 * @typedef {import('@models/@types/classifications').ClassificationGeneralModel} ClassificationGeneralData
 * @typedef {import('@models/@types/classifications').ClassificationYouthModel} ClassificationYouthData
 * @typedef {import('@models/@types/classifications').ClassificationTeamModel} ClassificationTeamData
 */

/**
 * DataService provides methods to load and query cycling race data from various models.
 * It supports initialization, auto-refresh, and a range of data accessors for races, teams, riders, and classifications.
 *
 * @class
 */
class DataService {
  DATA_SERVICE_ERROR = {
    NOT_INITIALIZED: "DataService must be initialized before querying data",
    LOAD_MODELS_FAILED: "Failed to load data models",
    INITIALIZATION_FAILED: "Failed to initialize data service",
    INVALID_INPUT: "Invalid input provided",
  };
  /**
   * Constructor for the DataService class.
   * @constructor
   */
  constructor(options = {}) {
    logOut(this.constructor.name, "Creating new instance");
    // Default options
    this.options = {
      autoRefresh: false,
      refreshInterval: 3600000, // 1 hour in ms
      watchFiles: false,
      watchDebounceMs: 60000, // 1 minute default
      dataDir: "./data/csv/",
      ...options,
    };

    // State
    this._failureCount = 0;
    this._baseInterval = options.refreshInterval || 3600000;
    this._initializing = false;
    this._disposed = false;
    this._refreshTimer = null;
    this._fileWatcher = null;
    this._debounceTimer = null;
    this.lastRefreshTime = null;
    this.isInitialized = false;

    // Initialize models
    this.races = new Races();
    this.stages = new RaceStages();
    this.stageResults = new RaceStageResults();
    this.teams = new Teams();
    this.riders = new Riders();
    this.raceRiders = new RaceRiders();
    this.classificationGeneral = new ClassificationGeneral();
    this.classificationMountain = new ClassificationMountains();
    this.classificationPoints = new ClassificationPoints();
    this.classificationTeam = new ClassificationTeam();
    this.classificationYouth = new ClassificationYouth();
  }

  /**
   * Initializes the repository by loading all data models.
   * If already initialized, does nothing unless forceRefresh is true.
   *
   * @param {boolean} [forceRefresh=false] - If true, forces a reload of all data models.
   * @returns {Promise<void>}
   * @throws {Error} If initialization fails.
   */
  async initialize(forceRefresh = false) {
    if (this._initializing) {
      logOut(
        this.constructor.name,
        "Initialization already in progress, skipping",
      );
      return;
    }
    logOut(this.constructor.name, "Initializing");

    if (this.isInitialized && !forceRefresh) return;

    this._initializing = true;

    try {
      // Ensure data directory exists before any async operations.
      // In production this is a normal directory. Symlinks are only expected
      // in local development; a broken symlink is treated as a configuration
      // error and reported clearly.
      const dataDir = this.options.dataDir;

      if (!existsSync(dataDir)) {
        let isBrokenSymlink = false;
        try {
          const linkStats = lstatSync(dataDir);
          isBrokenSymlink = linkStats.isSymbolicLink();
        } catch (err) {
          if (err.code !== "ENOENT") {
            throw err;
          }
        }

        if (isBrokenSymlink) {
          throw Object.assign(
            new Error(
              `${dataDir} is a symlink pointing to a missing target. ` +
                `Fix the symlink or create its target before starting the service.`,
            ),
            { statusCode: 500 },
          );
        }

        logOut(
          this.constructor.name,
          `Creating missing data directory ${dataDir}`,
        );
        mkdirSync(dataDir, { recursive: true });
      } else {
        const dataDirStats = statSync(dataDir);
        if (!dataDirStats.isDirectory()) {
          throw Object.assign(
            new Error(`${dataDir} exists but is not a directory`),
            { statusCode: 500 },
          );
        }
      }

      // Load all data models concurrently
      const loaded = await Promise.allSettled([
        this.races.read(),
        this.stages.read(),
        this.stageResults.read(),
        this.teams.read(),
        this.riders.read(),
        this.raceRiders.read(),
        this.classificationGeneral.read(),
        this.classificationMountain.read(),
        this.classificationPoints.read(),
        this.classificationTeam.read(),
        this.classificationYouth.read(),
      ]);

      // Set up auto refresh if enabled
      if (
        this.options.autoRefresh &&
        !this._refreshTimer &&
        typeof window === "undefined"
      ) {
        this._scheduleNextRefresh(this._baseInterval);
      }

      // Set up file watching if enabled (only in Node.js, not browser)
      if (
        this.options.watchFiles &&
        !this._fileWatcher &&
        typeof window === "undefined"
      ) {
        this._setupFileWatcher();
      }

      // Determine success and log all failures
      const failures = loaded.filter((r) => r.status === "rejected");
      if (failures.length) {
        failures.forEach((r) =>
          logError(
            this.constructor.name,
            r.reason?.message || String(r.reason),
          ),
        );
        this.isInitialized = false;
        this.lastRefreshTime = null;
        logError(
          this.constructor.name,
          this.DATA_SERVICE_ERROR.LOAD_MODELS_FAILED,
        );
        throw new Error(this.DATA_SERVICE_ERROR.INITIALIZATION_FAILED, {
          cause:
            failures.length === 1
              ? failures[0].reason
              : new AggregateError(
                  failures.map((f) => f.reason),
                  "Multiple models failed to load",
                ),
        });
      }

      this.isInitialized = true;
      this.lastRefreshTime = new Date();
      this._disposed = false;
    } finally {
      this._initializing = false;
    }
  }

  /**
   * Releases resources, such as timers, used by the service.
   *
   * @returns {void}
   */
  dispose() {
    if (this._disposed) return;
    this._disposed = true;

    logOut(this.constructor.name, "Disposing");

    if (this._refreshTimer) {
      clearTimeout(this._refreshTimer);
      this._refreshTimer = null;
    }

    if (this._debounceTimer) {
      clearTimeout(this._debounceTimer);
      this._debounceTimer = null;
    }

    if (this._fileWatcher) {
      this._fileWatcher.close();
      this._fileWatcher = null;
    }

    this.isInitialized = false;
    this.lastRefreshTime = null;
  }

  /**
   * Sets up file watching for CSV data directory.
   * Triggers debounced refresh when files change.
   *
   * @private
   * @returns {void}
   */
  _setupFileWatcher() {
    const dataDir = this.options.dataDir;

    try {
      this._fileWatcher = watch(
        dataDir,
        { recursive: true },
        (eventType, filename) => {
          // Only watch CSV files
          if (!filename || !filename.endsWith(".csv")) {
            return;
          }

          // Clear existing debounce timer
          if (this._debounceTimer) {
            clearTimeout(this._debounceTimer);
            this._debounceTimer = null;
          }

          const debounceSeconds = this.options.watchDebounceMs / 1000;
          logOut(
            this.constructor.name,
            `File ${filename} changed, scheduling refresh in ${debounceSeconds}s`,
          );

          // Start new debounce timer
          this._debounceTimer = setTimeout(async () => {
            try {
              logOut(
                this.constructor.name,
                "Refresh triggered by file watcher",
              );
              await this._refreshAndResetPolling();
            } catch (err) {
              logError(
                this.constructor.name,
                "File-triggered refresh failed",
                err?.message || String(err),
              );
            }
          }, this.options.watchDebounceMs);

          // Don't keep process alive for debounce timer
          this._debounceTimer.unref?.();
        },
      );

      logOut(this.constructor.name, `Watching ${dataDir} for changes`);
    } catch (err) {
      logError(
        this.constructor.name,
        `Failed to set up file watcher for ${dataDir}`,
        err?.message || String(err),
      );
    }
  }

  /**
   * Refreshes data and resets the polling timer to prevent
   * double refresh (watcher + polling close together).
   *
   * @private
   * @returns {Promise<void>}
   */
  async _refreshAndResetPolling() {
    // Clear polling timer to prevent immediate double refresh
    if (this._refreshTimer) {
      clearTimeout(this._refreshTimer);
      this._refreshTimer = null;
      logOut(
        this.constructor.name,
        "Polling timer reset after file-triggered refresh",
      );
    }

    await this.refreshData();

    // Reschedule polling timer if auto-refresh is enabled
    if (this.options.autoRefresh && typeof window === "undefined") {
      this._scheduleNextRefresh(this._baseInterval);
    }
  }

  /**
   * Schedules the next polling refresh.
   *
   * @private
   * @param {number} delay - Delay in milliseconds
   * @returns {void}
   */
  _scheduleNextRefresh(delay) {
    this._refreshTimer = setTimeout(async () => {
      try {
        await this.refreshData();
        this._scheduleNextRefresh(this._baseInterval);
      } catch (err) {
        this._failureCount++;
        const backoffDelay = Math.min(
          this._baseInterval * Math.pow(2, this._failureCount - 1),
          this._baseInterval * 8,
        );
        logError(this.constructor.name, err?.message || String(err), err);
        this._scheduleNextRefresh(backoffDelay);
      }
    }, delay);

    this._refreshTimer.unref?.();
  }

  /**
   * Refreshes all data from the source.
   *
   * @returns {Promise<void>}
   */
  async refreshData() {
    try {
      if (!this.isInitialized) {
        await this.initialize();
      } else {
        await this.initialize(true);
      }
      this._failureCount = 0; // Reset on success
      logOut(this.constructor.name, "Data refreshed");
    } catch (err) {
      this._failureCount++;
      const backoffDelay = Math.min(
        this._baseInterval * Math.pow(2, this._failureCount - 1),
        this._baseInterval * 8, // Max 8x backoff
      );
      logError(
        this.constructor.name,
        `Refresh failed (attempt ${this._failureCount}), next retry in ${backoffDelay}ms`,
      );
      throw err; // Re-throw for the interval callback to log
    }
  }

  /**
   * Returns all races for a given year.
   *
   * @param {number} year - The year to filter races by.
   * @returns {RaceData[]} Array of races for the specified year.
   * @throws {Error} If the service is not initialized or year is invalid.
   */
  seasonRaces(year) {
    if (!this.isInitialized) {
      throw new Error(this.DATA_SERVICE_ERROR.NOT_INITIALIZED);
    }
    if (!year) {
      throw new Error(this.DATA_SERVICE_ERROR.INVALID_INPUT);
    }
    return this.races.season(year);
  }

  /**
   * Retrieves details for a specific race.
   *
   * @param {Object} params - Query parameters.
   * @param {string} [params.raceUID] - Unique identifier for the race.
   * @param {string} [params.racePcsID] - PCS identifier for the race.
   * @param {number} [params.year] - Year of the race.
   * @returns {RaceData|undefined} The race details, or undefined if not found.
   * @throws {Error} If not initialized or if required parameters are missing.
   */
  raceDetails({ raceUID, racePcsID, year }) {
    if (!this.isInitialized) {
      throw new Error(this.DATA_SERVICE_ERROR.NOT_INITIALIZED);
    }

    if (!raceUID && !racePcsID) {
      throw new Error(this.DATA_SERVICE_ERROR.INVALID_INPUT);
    } else if (raceUID) {
      logOut(this.constructor.name, `raceUID ${raceUID} -> ${year}`);
      return this.races.raceUID(raceUID);
    } else if (racePcsID) {
      logOut(this.constructor.name, `racePcsID ${racePcsID} -> ${year}`);
      return this.races.racePcsID(racePcsID, year);
    }
  }

  /**
   * Returns all stages for a given race.
   *
   * @param {string} raceUID - Unique identifier for the race.
   * @returns {RaceStageData[]} Array of stages for the race.
   * @throws {Error} If the service is not initialized.
   */
  raceStages(raceUID) {
    if (!this.isInitialized) {
      throw new Error(this.DATA_SERVICE_ERROR.NOT_INITIALIZED);
    }
    return this.stages.stagesInRace(raceUID);
  }

  /**
   * Retrieves all teams participating in a specific race.
   *
   * @param {string} raceUID - The unique identifier of the race.
   * @returns {TeamData[]} Array of team details for the specified race.
   * @throws {Error} If the service is not initialized.
   */
  raceTeams(raceUID) {
    if (!this.isInitialized) {
      throw new Error(this.DATA_SERVICE_ERROR.NOT_INITIALIZED);
    }
    return this.teams.teamsInRace(raceUID);
  }

  /**
   * Retrieves details for a specific team by its ID.
   *
   * @param {string} teamID - The unique identifier of the team.
   * @returns {TeamData} The team details.
   * @throws {Error} If the service is not initialized.
   */
  raceTeam(teamID) {
    if (!this.isInitialized) {
      throw new Error(this.DATA_SERVICE_ERROR.NOT_INITIALIZED);
    }
    return this.teams.teamById(teamID);
  }

  /**
   * Retrieves all riders participating in a specific race.
   *
   * @param {string} raceUID - The unique identifier of the race.
   * @returns {RaceRiderData[]} Array of rider details for the specified race.
   * @throws {Error} If the service is not initialized.
   */
  ridersInRace(raceUID) {
    if (!this.isInitialized) {
      throw new Error(this.DATA_SERVICE_ERROR.NOT_INITIALIZED);
    }

    const ridersInRace = this.raceRiders
      .ridersInRace(raceUID)
      .reduce((ridersList, raceRider) => {
        if (!raceRider.riderPcsId) {
          logError("Data Service", "Rider without PCS Id");
          return ridersList;
        }

        const rider = this.riders.rows.find(
          (rider) => rider.riderPcsId == raceRider.riderPcsId,
        );
        if (!rider) {
          logError(
            "Data Service",
            `Rider not found with pcsID ${raceRider.riderPcsId}`,
          );
          ridersList.push(raceRider);
        } else {
          ridersList.push({
            ...raceRider,
            surname: rider.surname,
            firstNames: rider.firstNames,
            flag: rider.flag,
          });
        }
        return ridersList;
      }, []);

    return ridersInRace;
  }

  /**
   * Helper to retrieve classification results for all stages in a specific race.
   *
   * @private
   * @param {string} raceUID - The unique identifier of the race.
   * @param {Object} classificationModel - The model with a getStageRankings method.
   * @param {string} classificationName - Name for logging.
   * @returns {Array<Object[]>} Array of classification results, indexed by stage number.
   * @throws {Error} If the service is not initialized.
   */
  _getStageClassifications(raceUID, classificationModel, classificationName) {
    if (!this.isInitialized) {
      throw new Error(this.DATA_SERVICE_ERROR.NOT_INITIALIZED);
    }
    const stageRankings = [];
    for (const stage of this.stages.stagesInRace(raceUID)) {
      const results = classificationModel.getStageRankings(stage.stageUID);
      if (!results) {
        logError(
          this.constructor.name,
          `No ${classificationName} results for stage ${stage.stageUID}`,
        );
      } else {
        stageRankings[stage.stage] = results;
      }
    }
    return stageRankings;
  }

  /**
   * Retrieves results for all stages in a specific race.
   * Stages are indexed by the stage number in the returned array.
   * For example, a prologue is at index 0, otherwise stages start at 1.
   *
   * @param {string} raceUID - The unique identifier of the race.
   * @returns {Array<RaceStageResultData[]>} Array of stage results arrays, indexed by stage number.
   * @throws {Error} If the service is not initialized.
   */
  raceResults(raceUID) {
    return this._getStageClassifications(
      raceUID,
      this.stageResults,
      "stage results",
    );
  }

  /**
   * Retrieves general classification results for all stages in a specific race.
   *
   * @param {string} raceUID - The unique identifier of the race.
   * @returns {Array<ClassificationGeneralData[]>} Array of general classification results, indexed by stage number.
   * @throws {Error} If the service is not initialized.
   */
  raceClassificationsGeneral(raceUID) {
    return this._getStageClassifications(
      raceUID,
      this.classificationGeneral,
      "general classification",
    );
  }

  /**
   * Retrieves general classification results for all stages in a specific race.
   *
   * @param {string} raceUID - The unique identifier of the race.
   * @returns {Array<ClassificationYouthData[]>} Array of general classification results, indexed by stage number.
   * @throws {Error} If the service is not initialized.
   */
  raceClassificationsYouth(raceUID) {
    return this._getStageClassifications(
      raceUID,
      this.classificationYouth,
      "youth classification",
    );
  }

  /**
   * Retrieves points classification results for all stages in a specific race.
   *
   * @param {string} raceUID - The unique identifier of the race.
   * @returns {Array<ClassificationPointsData[]>} Array of points classification results, indexed by stage number.
   * @throws {Error} If the service is not initialized.
   */
  raceClassificationsPoints(raceUID) {
    return this._getStageClassifications(
      raceUID,
      this.classificationPoints,
      "points classification",
    );
  }

  /**
   * Retrieves mountains classification results for all stages in a specific race.
   *
   * @param {string} raceUID - The unique identifier of the race.
   * @returns {Array<ClassificationMountainData[]>} Array of mountains classification results, indexed by stage number.
   * @throws {Error} If the service is not initialized.
   */
  raceClassificationsMountain(raceUID) {
    return this._getStageClassifications(
      raceUID,
      this.classificationMountain,
      "mountains classification",
    );
  }

  /**
   * Retrieves team classification results for all stages in a specific race.
   *
   * @param {string} raceUID - The unique identifier of the race.
   * @returns {Array<ClassificationTeamData[]>} Array of team classification results, indexed by stage number.
   * @throws {Error} If the service is not initialized.
   */
  raceClassificationsTeams(raceUID) {
    return this._getStageClassifications(
      raceUID,
      this.classificationTeam,
      "team classification",
    );
  }
}

export default DataService;
