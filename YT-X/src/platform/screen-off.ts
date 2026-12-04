// Screen off while audio keeps playing; any remote key wakes it. With the Luna
// bridge the TV powers its panel down. The native Cobalt build has no bridge, so
// there a full-screen black layer stands in: the panel stays lit but shows black
// (the backlight is not switched off) and playback is left running.
//
// The layer is styled by the `.ytx-blackout` rule in ui/ui.css, not an inline
// style: everything YT-X paints goes through the nonced stylesheet, which is
// what the Cobalt page CSP lets through.

import { consumeKey, isSyntheticKey } from '../core/keys';
import { hasPalmBridge, lunaCall, TVPOWER_URI } from './luna';

/** Ignore input this long after the layer appears, so the press that chose "Screen Off" does not wake it. */
const WAKE_GRACE_MS = 600;

const BLACKOUT_CLASS = 'ytx-blackout';

/** Pointer input that wakes the screen; a Magic Remote OK click or wheel need not move the pointer. */
const WAKE_POINTER_EVENTS = ['mousemove', 'mousedown', 'wheel'] as const;

let blackout: HTMLDivElement | null = null;
/** The key that woke the screen, whose keyup is swallowed too. */
let wakeKeyCode: number | null = null;

function onWakeKeyUp(evt: KeyboardEvent): void {
  if (evt.keyCode !== wakeKeyCode) return;
  wakeKeyCode = null;
  window.removeEventListener('keyup', onWakeKeyUp, true);
  consumeKey(evt);
}

function hideBlackout(): void {
  blackout?.remove();
  blackout = null;
  window.removeEventListener('keydown', onWakeKey, true);
  for (const type of WAKE_POINTER_EVENTS) {
    window.removeEventListener(type, onWakePointer, true);
  }
  document.removeEventListener('webOSRelaunch', hideBlackout, true);
}

let shownAt = 0;
const settled = (): boolean => Date.now() - shownAt >= WAKE_GRACE_MS;

function onWakeKey(evt: KeyboardEvent): void {
  if (isSyntheticKey(evt)) return;
  // Consumed so the key that wakes the screen does not also act on the UI;
  // its keyup is consumed as well, since some YouTube handlers act on keyup.
  consumeKey(evt);
  if (!settled()) return;
  wakeKeyCode = evt.keyCode;
  window.addEventListener('keyup', onWakeKeyUp, true);
  hideBlackout();
}

function onWakePointer(): void {
  if (settled()) hideBlackout();
}

function showBlackout(): void {
  if (blackout) return;
  const layer = document.createElement('div');
  layer.className = BLACKOUT_CLASS;
  layer.setAttribute('aria-hidden', 'true');
  document.body.appendChild(layer);
  blackout = layer;
  shownAt = Date.now();
  window.addEventListener('keydown', onWakeKey, true);
  for (const type of WAKE_POINTER_EVENTS) {
    window.addEventListener(type, onWakePointer, true);
  }
  // A relaunch (home screen, deep link, cast) must never land behind the layer.
  document.addEventListener('webOSRelaunch', hideBlackout, true);
}

/** Whether the black layer is up; the Back remap leaves keys alone then so Back can wake the screen. */
export const isBlackedOut = (): boolean => blackout !== null;

/** @returns Whether the request was made; the TV may still refuse the Luna one. */
export function turnOffScreen(): boolean {
  if (hasPalmBridge()) {
    return lunaCall(TVPOWER_URI + 'turnOffScreen', {}) !== null;
  }
  showBlackout();
  return true;
}
