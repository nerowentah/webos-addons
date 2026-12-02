// Unit tests for the Back dialogs' key mapping (src/ui/exit-dialog-keys.ts):
// the Exit / Cancel dialog and the playback Leave / Pause / Keep playing one.

import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSrc } from '../lib/load-src.ts';

type Choice = 'exit' | 'cancel';
type PlaybackChoice = 'leave' | 'pause' | 'keep';
interface Step<C> {
  focus: C;
  action: C | null;
}
interface Mod {
  DEFAULT_EXIT_CHOICE: Choice;
  DEFAULT_PLAYBACK_CHOICE: PlaybackChoice;
  PLAYBACK_CHOICES: readonly PlaybackChoice[];
  exitDialogKey(keyCode: number, focus: Choice): Step<Choice>;
  exitDialogKey(
    keyCode: number,
    focus: PlaybackChoice,
    choices: readonly PlaybackChoice[],
    safe: PlaybackChoice
  ): Step<PlaybackChoice>;
}

const {
  DEFAULT_EXIT_CHOICE,
  DEFAULT_PLAYBACK_CHOICE,
  PLAYBACK_CHOICES,
  exitDialogKey
} = await loadSrc<Mod>('ui/exit-dialog-keys.ts');

const LEFT = 37;
const RIGHT = 39;
const ENTER = 13;
const BACK = 461;
const ESCAPE = 27;

test('Left and Right move focus between Exit and Cancel', () => {
  assert.deepEqual(exitDialogKey(RIGHT, 'exit'), {
    focus: 'cancel',
    action: null
  });
  assert.deepEqual(exitDialogKey(LEFT, 'cancel'), {
    focus: 'exit',
    action: null
  });
  assert.deepEqual(exitDialogKey(LEFT, 'exit'), {
    focus: 'exit',
    action: null
  });
  assert.deepEqual(exitDialogKey(RIGHT, 'cancel'), {
    focus: 'cancel',
    action: null
  });
});

test('Enter activates the focused button', () => {
  assert.equal(exitDialogKey(ENTER, 'exit').action, 'exit');
  assert.equal(exitDialogKey(ENTER, 'cancel').action, 'cancel');
});

test('the dialog opens on Cancel, so a stray OK does not exit', () => {
  assert.equal(DEFAULT_EXIT_CHOICE, 'cancel');
});

test('Back and Escape cancel from either button', () => {
  for (const key of [BACK, ESCAPE]) {
    assert.equal(exitDialogKey(key, 'exit').action, 'cancel');
    assert.equal(exitDialogKey(key, 'cancel').action, 'cancel');
  }
});

test('other keys change nothing', () => {
  for (const key of [38, 40, 32, 403]) {
    assert.deepEqual(exitDialogKey(key, 'exit'), {
      focus: 'exit',
      action: null
    });
  }
});

const playback = (key: number, focus: PlaybackChoice) =>
  exitDialogKey(key, focus, PLAYBACK_CHOICES, 'keep');

test('playback dialog: Left/Right walk Leave, Pause, Keep playing and stop at the ends', () => {
  assert.equal(playback(RIGHT, 'leave').focus, 'pause');
  assert.equal(playback(RIGHT, 'pause').focus, 'keep');
  assert.equal(playback(RIGHT, 'keep').focus, 'keep');
  assert.equal(playback(LEFT, 'keep').focus, 'pause');
  assert.equal(playback(LEFT, 'pause').focus, 'leave');
  assert.equal(playback(LEFT, 'leave').focus, 'leave');
});

test('playback dialog opens on Keep playing, and Back or Escape pick it', () => {
  assert.equal(DEFAULT_PLAYBACK_CHOICE, 'keep');
  for (const key of [BACK, ESCAPE]) {
    for (const focus of PLAYBACK_CHOICES) {
      assert.equal(playback(key, focus).action, 'keep');
    }
  }
});

test('playback dialog: Enter activates the focused button', () => {
  for (const focus of PLAYBACK_CHOICES) {
    assert.equal(playback(ENTER, focus).action, focus);
  }
});
