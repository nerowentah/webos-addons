import { flushLog, logEvent, pushRing } from './diag';
import { panelState } from '../ui/panel-state';
import { requestExit, requestPlaybackBack } from '../ui/exit-dialog';
import { setPageCloseHandler } from '../platform/close-on-exit';
import { shouldExitOnBack } from './exit-on-back';
import { isCobaltUa } from '../platform/is-native';
import { isBlackedOut } from '../platform/screen-off';
import { consumeKey, REMOTE_KEYS, isSyntheticKey, sendKey } from './keys';
import { SELECTORS, getVideo, isShortsPage, isWatchPage } from './utils';
import {
  beginLeavePlayback,
  isLeavingPlayback,
  type LeaveSnapshot
} from './leave-playback';

interface ExitTrace {
  at: number;
  via: 'back' | 'page-close';
  hash: string;
  search: string;
}

/** Keeps the last exit requests in window.__ytxExit, so the debug port can show whether a close came from a cast handoff (see block-webos-cast.ts) before a guard is added. */
function trace(via: ExitTrace['via']): void {
  try {
    logEvent('exit', `${via} ${location.hash.split('?')[0] ?? ''}`);
    // The page may be gone before the debounced save.
    flushLog();
    pushRing<ExitTrace>(
      '__ytxExit',
      { at: Date.now(), via, hash: location.hash, search: location.search },
      8
    );
  } catch {
    // Tracing must never get in the way of exiting.
  }
}

interface LeaveTrace extends LeaveSnapshot {
  at: number;
  escape: number;
}

/** Keeps the last leave-playback Escapes in window.__ytxLeave, so the debug port shows which layer each Escape peeled. */
function traceLeave(escape: number, snapshot: LeaveSnapshot): void {
  try {
    logEvent('leave', String(escape));
    pushRing<LeaveTrace>(
      '__ytxLeave',
      { at: Date.now(), escape, ...snapshot },
      12
    );
  } catch {
    // Tracing must never get in the way of leaving.
  }
}

/** A Back keydown was consumed and its keyup is still to come. */
let backKeyHeld = false;

/**
 * Leaves the player page with the Escape sequence (see leave-playback.ts). Both
 * builds need it: a synthetic Back (461) is ignored by the web build, measured
 * on the TV, while a synthetic Escape peels the player one layer at a time.
 */
function leavePlayback(sendBack: () => void): void {
  beginLeavePlayback({
    sendEscape: (n, at) => {
      traceLeave(n, at);
      sendBack();
    },
    onPlayerPage: () => isWatchPage() || isShortsPage(),
    overlayOpen: () => {
      const active = document.activeElement;
      return !!active?.closest?.(SELECTORS.PLAYER_OVERLAY);
    },
    // Not `paused`: a paused video is still loaded (see leave-playback.ts).
    playerTornDown: () => {
      const video = getVideo();
      return !video || video.readyState === 0 || video.ended;
    },
    setTimer: (fn, ms) => window.setTimeout(fn, ms),
    clearTimer: (id) => window.clearTimeout(id as number),
    now: () => Date.now()
  });
}

/**
 * Back handling, registered after the panel's handler so an open settings panel
 * still consumes Back first:
 * - On a player page (watch or shorts), every UA, Back asks "Leave video?"
 *   (Leave / Pause / Keep playing) and leaves playback running meanwhile;
 *   Leave then peels the page back (see leave-playback.ts).
 * - At the YouTube home page (every user agent) Back asks "Close YouTube-X?"
 *   instead of letting the page leave the app on its own.
 * - Under the Cobalt UA, YouTube reads Escape (27) as Back and ignores webOS's
 *   keyCode 461, so elsewhere the press is re-sent as a real Escape.
 *
 * Also routes the page's own window.close() (YouTube's exit dialog, the cast
 * handoff) through the same dialog.
 */
export function initExitKeys(): void {
  setPageCloseHandler(() => {
    trace('page-close');
    requestExit();
  });

  const cobalt = isCobaltUa();

  const sendBack = (): void =>
    sendKey(REMOTE_KEYS.ESCAPE, document.activeElement ?? document.body);

  window.addEventListener(
    'keydown',
    (evt) => {
      if (
        evt.keyCode !== REMOTE_KEYS.BACK.keyCode ||
        isSyntheticKey(evt) ||
        isBlackedOut()
      ) {
        return;
      }
      const onPlayerPage = isWatchPage() || isShortsPage();
      if (onPlayerPage) {
        // Back on a player page asks first: Leave, Pause or Keep playing, so a
        // stray press never drops the video. Playback runs on behind the dialog.
        consumeKey(evt);
        backKeyHeld = true;
        if (evt.repeat || isLeavingPlayback()) return;
        requestPlaybackBack({
          leave: () => leavePlayback(sendBack),
          pause: () => getVideo()?.pause()
        });
        return;
      }
      const atRoot = shouldExitOnBack({
        panelVisible: panelState.visible,
        hash: location.hash,
        onPlayerPage
      });
      if (!atRoot && !cobalt) return;
      consumeKey(evt);
      backKeyHeld = true;
      if (atRoot) {
        if (!evt.repeat) {
          trace('back');
          requestExit();
        }
        return;
      }
      sendBack();
    },
    true
  );

  // The keydown was consumed, so its keyup must not reach YouTube either.
  window.addEventListener(
    'keyup',
    (evt) => {
      if (
        evt.keyCode !== REMOTE_KEYS.BACK.keyCode ||
        isSyntheticKey(evt) ||
        !backKeyHeld
      ) {
        return;
      }
      backKeyHeld = false;
      consumeKey(evt);
    },
    true
  );
}
