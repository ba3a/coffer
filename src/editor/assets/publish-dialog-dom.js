import { createPublishFlow, dateNotice, fileText, issueText, shortHash } from './publish-dialog.js';

/** The Publish dialog on the editor page. Browser code only; the steps are in `publish-dialog.js`. */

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
 * @param {string} label
 * @param {() => void} onClick
 * @param {string | null} [disabledReason] Why the button is off; shown beside it.
 * @returns {HTMLElement}
 */
function button(label, onClick, disabledReason = null) {
  const node = /** @type {HTMLButtonElement} */ (element('button', '', label));
  node.type = 'button';
  if (disabledReason !== null) {
    node.disabled = true;
    node.title = disabledReason;
  }
  node.addEventListener('click', onClick);
  return node;
}

/** @param {string} title @param {string[]} items @param {string} className */
function list(title, items, className) {
  const section = element('section', className);
  section.append(element('h3', '', title));
  const ul = element('ul');
  for (const item of items) ul.append(element('li', '', item));
  section.append(ul);
  return section;
}

/**
 * Opens the dialog and starts the checks.
 *
 * @param {object} options
 * @param {string} [options.noun] What the dialog calls the document.
 * @param {() => Promise<void>} options.flush Saves the document first.
 * @param {() => Promise<{ status: number, body: any }>} options.checks
 * @param {(request: { message: string, removeDraft: boolean }, onProgress: (text: string) => void) => Promise<{ status: number, body: any }>} options.publish
 * @param {() => Promise<void>} [options.onPublished]
 */
export function openPublishDialog({ noun = 'document', flush, checks, publish, onPublished }) {
  const dialog = /** @type {HTMLDialogElement} */ (element('dialog', 'publish-dialog'));
  dialog.setAttribute('aria-label', 'Publish');
  const body = element('div', 'publish-body');
  const actions = element('div', 'publish-actions');
  const close = button('Close', () => dialog.close());
  dialog.append(element('h2', '', 'Publish'), body, actions);
  // Escape must not close the dialog while the publish runs.
  dialog.addEventListener('cancel', (event) => {
    if (close.disabled) event.preventDefault();
  });
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();

  /** @type {HTMLTextAreaElement | null} */
  let messageBox = null;
  const flow = createPublishFlow({ flush, checks, publish, onPublished, onState: draw });

  /** @param {any} state */
  function draw(state) {
    const keepMessage = messageBox !== null && state.kind === 'review' ? messageBox.value : null;
    const refocus = messageBox !== null && document.activeElement === messageBox;
    body.replaceChildren();
    actions.replaceChildren();
    messageBox = null;
    close.disabled = state.kind === 'running';
    switch (state.kind) {
      case 'checking':
        body.append(element('p', 'publish-progress', `Saving and checking the ${noun}…`));
        break;
      case 'refused': {
        const reason = element('p', 'publish-refusal', state.reason);
        reason.setAttribute('role', 'alert');
        body.append(reason);
        if (state.errors.length > 0) body.append(list('Errors', state.errors.map(issueText), 'publish-errors'));
        if (state.warnings.length > 0) body.append(list('Warnings', state.warnings.map(issueText), 'publish-warnings'));
        actions.append(button('Publish', () => {}, state.reason), close);
        break;
      }
      case 'review': {
        const notice = dateNotice(state, noun);
        if (notice !== null) body.append(element('p', 'publish-notice', notice));
        if (state.warnings.length > 0) body.append(list(`${state.warnings.length} warning${state.warnings.length === 1 ? '' : 's'}`, state.warnings.map(issueText), 'publish-warnings'));
        body.append(list('Files to commit', state.files.map(fileText), 'publish-files'));
        if (state.others.length > 0) body.append(list('Other changes not included', state.others.map(fileText), 'publish-others'));
        const label = element('label', '', 'Commit message');
        messageBox = /** @type {HTMLTextAreaElement} */ (element('textarea', 'publish-message'));
        messageBox.rows = 2;
        messageBox.value = keepMessage ?? state.message;
        messageBox.addEventListener('input', () => flow.setMessage(/** @type {HTMLTextAreaElement} */ (messageBox).value));
        label.append(messageBox);
        body.append(label);
        if (refocus) messageBox.focus();
        if (!state.acknowledged) {
          actions.append(button('Continue despite the warnings', () => flow.acknowledge()));
        }
        for (const action of state.actions) {
          actions.append(button(action.label, () => void flow.publish(action.removeDraft), state.disabledReason));
        }
        if (state.disabledReason !== null) {
          const why = element('p', 'publish-why', state.disabledReason);
          body.append(why);
        }
        actions.append(close);
        break;
      }
      case 'running': {
        const log = element('ul', 'publish-log');
        for (const line of state.lines) log.append(element('li', '', line));
        body.append(element('p', 'publish-progress', 'Publishing…'), log);
        break;
      }
      case 'done': {
        const line = element('p', 'publish-result', state.line);
        line.setAttribute('role', 'status');
        body.append(line);
        actions.append(close);
        break;
      }
      case 'push-failed': {
        const said = element('p', 'publish-refusal', `The commit ${shortHash(state.commit)} is made, but the push failed. The commit stays.`);
        said.setAttribute('role', 'alert');
        const output = element('pre', 'publish-output', state.output);
        body.append(said, output);
        actions.append(button('Push again', () => void flow.pushAgain()), close);
        break;
      }
      case 'error': {
        const said = element('p', 'publish-refusal', state.message);
        said.setAttribute('role', 'alert');
        body.append(said);
        if (state.output) body.append(element('pre', 'publish-output', String(state.output)));
        actions.append(close);
        break;
      }
      default:
        break;
    }
  }

  void flow.start();
}
