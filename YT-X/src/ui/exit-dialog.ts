// The confirmation dialogs for Back. Two kinds share one implementation:
// - "Close YouTube-X?" (Back at the home page, YouTube's own window.close):
//   every exit path ends here, so the remote cannot drop out of the app by
//   accident. Exit force-closes; Cancel and Back return to the page.
// - "Leave video?" (Back on a player page): Leave, Pause or Keep playing. Back
//   and Keep playing change nothing, so playback is never interrupted by a
//   stray press.

import { PANEL } from '../config/ui-text';
import { configRead } from '../config/config';
import { isSyntheticKey } from '../core/keys';
import { isClosing } from '../platform/app-close';
import { forceClose } from '../platform/close-on-exit';
import { isBlackedOut } from '../platform/screen-off';
import { resolvePanelCareMode } from '../platform/tv-specs';
import { createElement } from './dom';
import {
  DEFAULT_EXIT_CHOICE,
  DEFAULT_PLAYBACK_CHOICE,
  EXIT_CHOICES,
  PLAYBACK_CHOICES,
  exitDialogKey
} from './exit-dialog-keys';

interface OpenDialog {
  root: HTMLElement;
  choices: readonly string[];
  /** The choice Back and Escape pick. */
  safe: string;
  buttons: Record<string, HTMLElement>;
  focus: string;
  /** Where focus was before the dialog took it. */
  opener: HTMLElement | null;
  /** Runs after the dialog is gone. */
  onChoice: (choice: string) => void;
}

let open: OpenDialog | null = null;

const consume = (evt: Event): void => {
  evt.preventDefault();
  evt.stopImmediatePropagation();
};

function setFocus(dialog: OpenDialog, choice: string): void {
  dialog.focus = choice;
  for (const key of dialog.choices) {
    dialog.buttons[key]?.classList.toggle('ytx-focused', key === choice);
  }
  dialog.buttons[choice]?.focus();
}

function dismiss(): void {
  const dialog = open;
  if (!dialog) return;
  open = null;
  dialog.root.remove();
  const target = dialog.opener;
  if (target?.isConnected) target.focus();
}

function settle(choice: string): void {
  const dialog = open;
  if (!dialog) return;
  dismiss();
  dialog.onChoice(choice);
}

/** Whether a Back dialog is up; Back presses are then the dialog's, not the page's. */
export const isExitDialogOpen = (): boolean => open !== null;

function onKey(evt: KeyboardEvent): void {
  const dialog = open;
  if (!dialog) return;
  // The dialog is modal: every real key press is ours, whether or not it does anything.
  if (isSyntheticKey(evt)) return;
  consume(evt);
  if (evt.repeat) return;
  const step = exitDialogKey(
    evt.keyCode,
    dialog.focus,
    dialog.choices,
    dialog.safe
  );
  if (step.action) {
    settle(step.action);
    return;
  }
  if (step.focus !== dialog.focus) setFocus(dialog, step.focus);
}

function showDialog(
  title: string,
  choices: readonly string[],
  labels: Record<string, string>,
  initial: string,
  safe: string,
  onChoice: (choice: string) => void
): void {
  const buttons: Record<string, HTMLElement> = {};
  for (const choice of choices) {
    buttons[choice] = createElement('button', {
      class: 'ytx-exit-btn',
      type: 'button',
      text: labels[choice] ?? choice,
      events: {
        click: () => settle(choice),
        mouseenter: () => open && setFocus(open, choice)
      }
    });
  }
  const care = resolvePanelCareMode(configRead('panelCareMode'));
  const root = createElement(
    'div',
    {
      class: `ytx-exit-dialog${care === 'oled' ? ' oled-care' : care === 'qned' ? ' qned-care' : ''}`,
      role: 'alertdialog',
      'aria-modal': 'true',
      'aria-label': title
    },
    createElement(
      'div',
      { class: 'ytx-exit-box' },
      createElement('div', { class: 'ytx-exit-title', text: title }),
      createElement(
        'div',
        { class: 'ytx-exit-actions' },
        ...choices.map((choice) => buttons[choice] as HTMLElement)
      )
    )
  );
  const active = document.activeElement;
  const dialog: OpenDialog = {
    root,
    choices,
    safe,
    buttons,
    focus: initial,
    opener:
      active instanceof HTMLElement && active !== document.body ? active : null,
    onChoice
  };
  open = dialog;
  document.body.appendChild(root);
  setFocus(dialog, initial);
}

/**
 * Asks whether to close the app. With the screen blacked out the dialog would
 * sit unseen under the black layer and nothing could answer it, so it closes
 * straight away; a close already under way, or a dialog already up, makes this
 * a no-op.
 */
export function requestExit(): void {
  if (isClosing() || open) return;
  if (isBlackedOut()) {
    forceClose();
    return;
  }
  const text = PANEL.exitDialog;
  showDialog(
    text.title,
    EXIT_CHOICES,
    text,
    DEFAULT_EXIT_CHOICE,
    DEFAULT_EXIT_CHOICE,
    (choice) => {
      if (choice === 'exit') forceClose();
    }
  );
}

export interface PlaybackBackHandlers {
  /** Leave the player page. */
  leave(): void;
  /** Pause the video and stay on the page. */
  pause(): void;
}

/**
 * Back on a player page: asks Leave, Pause or Keep playing. Opens on Keep
 * playing, and Back picks it too; it does nothing to the video, so playback
 * carries on behind the dialog. A dialog already up, or a close under way,
 * makes this a no-op.
 */
export function requestPlaybackBack(handlers: PlaybackBackHandlers): void {
  if (isClosing() || open) return;
  const text = PANEL.playbackDialog;
  showDialog(
    text.title,
    PLAYBACK_CHOICES,
    text,
    DEFAULT_PLAYBACK_CHOICE,
    DEFAULT_PLAYBACK_CHOICE,
    (choice) => {
      if (choice === 'leave') handlers.leave();
      else if (choice === 'pause') handlers.pause();
    }
  );
}

/** Keeps focus inside the dialog; YouTube's focus engine would otherwise take it. */
function onFocusIn(evt: FocusEvent): void {
  const dialog = open;
  if (!dialog) return;
  const target = evt.target;
  if (target instanceof Node && dialog.root.contains(target)) return;
  dialog.buttons[dialog.focus]?.focus();
}

/**
 * Registers the dialog's capture-phase key handler once, ahead of YouTube's, so
 * it owns every key while the dialog is up. Inert while the dialog is closed.
 */
export function initExitDialogKeys(): void {
  window.addEventListener('keydown', onKey, true);
  document.addEventListener('focusin', onFocusIn, true);
}
