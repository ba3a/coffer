import { panelModel } from './location-panel.js';

/**
 * The dialog of the location and camera panel. Browser code only; the words are
 * made by `panelModel`.
 */

/**
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * Opens the panel for one image.
 *
 * @param {object} options
 * @param {string} options.name Image path.
 * @param {string} [options.noun] What the choices call the document.
 * @param {() => Promise<any>} options.load Reads the answer of the server.
 * @param {(setting: 'location' | 'camera', value: string | null) => Promise<void>} options.save Writes or removes the override; rejects with the reason.
 */
export function openLocationPanel({ name, noun, load, save }) {
  const dialog = /** @type {HTMLDialogElement} */ (element('dialog', 'location-panel'));
  dialog.setAttribute('aria-label', `Location and camera of ${name}`);
  const body = element('div');
  const message = element('p', 'location-error');
  message.setAttribute('role', 'alert');
  message.hidden = true;
  const close = element('button', '', 'Close');
  close.setAttribute('type', 'button');
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => dialog.remove());
  dialog.append(element('h2', '', name), body, message, close);
  document.body.append(dialog);
  dialog.showModal();

  async function render() {
    let model;
    try {
      model = panelModel(await load(), noun);
    } catch (error) {
      message.textContent = error instanceof Error ? error.message : String(error);
      message.hidden = false;
      return;
    }
    message.hidden = true;
    const sections = [
      ['Location', 'location', model.location, model.original],
      ['Camera', 'camera', model.camera, null],
    ];
    body.replaceChildren(
      ...sections.map(([title, setting, part, original]) => {
        const section = element('section', 'location-section');
        section.append(element('h3', '', /** @type {string} */ (title)));
        if (original) section.append(element('p', '', /** @type {string} */ (original)));
        section.append(
          element('p', '', `Policy in force: ${part.policy}, from ${part.source}.`),
          element('p', '', `The published image carries: ${part.published}`),
        );
        const group = element('div', 'location-choices');
        group.setAttribute('role', 'group');
        group.setAttribute('aria-label', `${title} policy`);
        for (const choice of part.choices) {
          const button = element('button', 'location-choice', choice.label);
          button.setAttribute('type', 'button');
          button.setAttribute('aria-pressed', String(choice.active));
          button.addEventListener('click', async () => {
            try {
              await save(/** @type {'location'} */ (setting), choice.value);
            } catch (error) {
              message.textContent = error instanceof Error ? error.message : String(error);
              message.hidden = false;
              return;
            }
            await render();
          });
          group.append(button);
        }
        if (part.choices.length > 0) section.append(group);
        return section;
      }),
    );
  }
  void render();
}
