import {
  CLASSIFICATION_TYPES,
  CLASSIFICATION_UI_OPTIONS,
  isValidClassificationType,
} from "@cycling/classification/classification";

/**
 * @param {import('@server/controllers/raceController').RaceContent} content
 * @param {number} [stage]
 * @param {string} [classification]
 * @param {string} [racePcsID]
 * @returns {Object}
 */
export function racePagePresenter(
  content,
  stage = null,
  classification = null,
  racePcsID = null,
) {
  const keywords = ["cycling", "tour", "ranking", content.race?.raceName];
  const displayedStage = content.stages[stage ?? content.stagesCompleted];

  const classifications = CLASSIFICATION_UI_OPTIONS.reduce(
    (results, option) => {
      const safeClassification = isValidClassificationType(classification)
        ? classification
        : null;

      const newOption = {
        ...option,
        active: Boolean(
          safeClassification && option.type === safeClassification,
        ),
      };

      if (option.type === CLASSIFICATION_TYPES.STAGE && content.results) {
        newOption.active =
          !safeClassification || option.type === safeClassification;
        results.push(newOption);
      } else if (option.type && content.classifications?.[option.type]) {
        results.push(newOption);
      }

      return results;
    },
    [],
  );

  const race = content.race;
  const breadcrumbs = [];

  if (race && racePcsID) {
    const raceHref = `/race/${racePcsID}/${race.year}`;
    const stageNumber = displayedStage?.stage;
    const activeClassification = classifications.find((option) => option.active);

    breadcrumbs.push(
      { label: String(race.year), href: `/season/${race.year}` },
      { label: race.raceName, href: raceHref },
    );

    if (Number.isInteger(stageNumber)) {
      breadcrumbs.push({
        label: stageNumber === 0 ? "Prologue" : `Stage ${stageNumber}`,
        href: `${raceHref}/${stageNumber}`,
      });

      if (
        classification &&
        activeClassification &&
        activeClassification.type !== CLASSIFICATION_TYPES.STAGE
      ) {
        breadcrumbs.push({
          label: activeClassification.label,
          href: `${raceHref}/${stageNumber}/${activeClassification.type}`,
        });
      }
    }
  }

  return {
    title: "Tour Rankings",
    description: "A web application for tracking and ranking tours.",
    keywords,
    race: content.race,
    stage: displayedStage,
    classifications,
    breadcrumbs,
  };
}
