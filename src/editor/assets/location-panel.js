/**
 * The location and camera panel of a card: what the original holds, the policy
 * in force and where it comes from, what the published image carries, and the
 * control that writes or removes the `images:` override of the post.
 */

/** Policies a setting accepts, from the strictest. */
export const CHOICES = Object.freeze({
  location: Object.freeze(['strip', 'coarse', 'keep']),
  camera: Object.freeze(['strip', 'keep']),
});

const LABELS = Object.freeze({ strip: 'Strip', coarse: 'Coarse', keep: 'Keep' });

/**
 * @param {{ latitude: number, longitude: number }} position
 * @returns {string}
 */
function coordinates(position) {
  return `${position.latitude}, ${position.longitude}`;
}

/**
 * The words and the choices of the panel for an answer of the server.
 *
 * @param {any} answer Body of `GET images/{name}/location`.
 * @param {string} [noun] What the choices call the document.
 * @returns {{ original: string, location: { policy: string, source: string, published: string, choices: { value: string | null, label: string, active: boolean }[] }, camera: { policy: string, source: string, published: string, choices: { value: string | null, label: string, active: boolean }[] } }}
 */
export function panelModel(answer, noun = 'document') {
  /**
   * @param {'location' | 'camera'} setting
   * @param {{ value: string, source: string }} decision
   */
  const choices = (setting, decision) => {
    // A document whose `images:` entries the build does not read offers no choice.
    if (answer.settable === false) return [];
    const override = answer.override[setting];
    return [
      { value: null, label: `Use the ${noun}'s policy`, active: override === null },
      ...CHOICES[setting].map((value) => ({ value, label: LABELS[/** @type {'strip'} */ (value)], active: override === value })),
    ];
  };
  const place = answer.published.position;
  /** @type {Record<string, string>} */
  const carries = {
    nothing: 'No position.',
    coarse: place ? `A rounded position (${coordinates(place)}).` : 'A rounded position.',
    exact: place ? `The exact position (${coordinates(place)}).` : 'The exact position.',
  };
  return {
    original: answer.position === null ? 'The original holds no position.' : `The original holds the position ${coordinates(answer.position)}.`,
    location: {
      policy: answer.location.value,
      source: answer.location.source,
      published: answer.position === null ? 'No position.' : carries[answer.published.location],
      choices: choices('location', answer.location),
    },
    camera: {
      policy: answer.cameraPolicy.value,
      source: answer.cameraPolicy.source,
      published: !answer.camera ? 'The original holds no camera data.' : answer.published.camera ? 'The camera data is kept.' : 'No camera data.',
      choices: choices('camera', answer.cameraPolicy),
    },
  };
}
