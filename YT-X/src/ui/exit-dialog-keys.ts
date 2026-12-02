// Key handling for the Exit / Cancel dialog and the playback Back dialog, kept
// DOM-free so it is unit-testable. Buttons sit side by side; Left/Right step
// along them.

import { REMOTE_KEYS } from '../core/keys';

export type ExitChoice = 'exit' | 'cancel';
export type PlaybackChoice = 'leave' | 'pause' | 'keep';

/** Exit on the left, Cancel on the right. */
export const EXIT_CHOICES: readonly ExitChoice[] = ['exit', 'cancel'];
/** Leave on the left, Keep playing on the right. */
export const PLAYBACK_CHOICES: readonly PlaybackChoice[] = [
  'leave',
  'pause',
  'keep'
];

/** Focused when the dialog opens: Cancel, so a stray OK cannot close the app. */
export const DEFAULT_EXIT_CHOICE: ExitChoice = 'cancel';
/** Focused when the playback dialog opens: Keep playing, so a stray OK changes nothing. */
export const DEFAULT_PLAYBACK_CHOICE: PlaybackChoice = 'keep';

export interface ExitDialogStep<C extends string = ExitChoice> {
  /** The button that has focus after the key. */
  focus: C;
  /** Set when the key settles the dialog. */
  action: C | null;
}

/**
 * Left/Right move focus (clamped at the ends), Enter activates the focused
 * button, Back (and the Escape that Cobalt sends for it) picks `safe`. Every
 * other key leaves the state alone; the dialog is modal, so the caller consumes
 * all of them regardless.
 */
export function exitDialogKey<C extends string = ExitChoice>(
  keyCode: number,
  focus: C,
  choices: readonly C[] = EXIT_CHOICES as unknown as readonly C[],
  safe: C = DEFAULT_EXIT_CHOICE as unknown as C
): ExitDialogStep<C> {
  const index = Math.max(0, choices.indexOf(focus));
  const move = (to: number): ExitDialogStep<C> => ({
    focus: choices[Math.min(choices.length - 1, Math.max(0, to))] ?? focus,
    action: null
  });
  switch (keyCode) {
    case REMOTE_KEYS.LEFT.keyCode:
      return move(index - 1);
    case REMOTE_KEYS.RIGHT.keyCode:
      return move(index + 1);
    case REMOTE_KEYS.ENTER.keyCode:
      return { focus, action: focus };
    case REMOTE_KEYS.BACK.keyCode:
    case REMOTE_KEYS.ESCAPE.keyCode:
      return { focus, action: safe };
    default:
      return { focus, action: null };
  }
}
