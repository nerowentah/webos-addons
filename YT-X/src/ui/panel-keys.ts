// Focus containment and D-pad / Magic Remote navigation for the open options
// panel.

import {
  REMOTE_KEYS,
  isSyntheticKey,
  consumeKey,
  ARROW_DIRECTIONS
} from '../core/keys';
import { findSpatialNeighbor, type Direction } from './panel-nav';
import { showOptionsPanel } from './panel-controller';
import { panelState } from './panel-state';

// Magic Remote navigation: the panel overlay is invisible to the host's spatial
// focus engine, so this capture-phase handler (registered before YouTube's) drives D-pad focus itself; inert when the panel is closed.

const PANEL_FOCUSABLE_SELECTOR =
  '.ytx-tab-btn, .ytx-close-btn, .ytx-cycle-row, ' +
  'input[type="checkbox"]:not([disabled])';

// Visible focusable controls in DOM order; the two guards drop hidden pages and negative tabindex, so no page-aware query is needed. getClientRects, not offsetParent, which partial CSSOM engines may leave undefined.
function panelFocusables(): HTMLElement[] {
  if (!panelState.panel) return [];
  return Array.from(
    panelState.panel.querySelectorAll<HTMLElement>(PANEL_FOCUSABLE_SELECTOR)
  ).filter((el) => el.tabIndex >= 0 && el.getClientRects().length > 0);
}

const isHorizontal = (direction: Direction): boolean =>
  direction === 'ArrowLeft' || direction === 'ArrowRight';

function handlePanelNavKey(evt: KeyboardEvent): void {
  const panel = panelState.panel;
  if (!panelState.visible || !panel) return;
  // Synthetic events (sendKey) are not remote presses; real input only, same contract as keyboard-search.ts.
  if (isSyntheticKey(evt)) return;

  // Remote Back closes the panel from the capture phase, so it works even when
  // focus has escaped the panel, and it is consumed so YouTube's own back
  // handling cannot navigate the page out from under an open panel. webOS
  // reports the key as keyCode 461; `key` is not stable across engines, so
  // Escape and Backspace (keyboards, Cobalt) close it too.
  if (
    evt.keyCode === REMOTE_KEYS.BACK.keyCode ||
    evt.key === 'Back' ||
    evt.key === 'Escape' ||
    evt.code === 'Backspace'
  ) {
    consumeKey(evt);
    showOptionsPanel(false);
    return;
  }

  const focused =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  const inPanel = focused !== null && panel.contains(focused);

  const direction = ARROW_DIRECTIONS.get(evt.keyCode);
  if (direction) {
    // On a value row, Left/Right step the value itself and never move focus.
    if (
      focused &&
      inPanel &&
      isHorizontal(direction) &&
      focused.classList.contains('ytx-cycle-row')
    ) {
      const arrows = focused.querySelectorAll<HTMLElement>('.arrow-btn');
      const target =
        direction === 'ArrowLeft' ? arrows[0] : arrows[arrows.length - 1];
      if (target) {
        consumeKey(evt);
        target.click();
      }
      return;
    }

    const list = panelFocusables();
    const first = list[0];
    if (!first) return;

    if (!focused || !inPanel || focused === panel) {
      consumeKey(evt);
      first.focus();
      return;
    }

    const next = findSpatialNeighbor(focused, list, direction);
    consumeKey(evt);
    if (next) next.focus();
    return;
  }

  // Space cycles a cycle row too; checkboxes already toggle on Space natively.
  if (
    evt.keyCode === REMOTE_KEYS.SPACE.keyCode &&
    focused &&
    inPanel &&
    focused.classList.contains('ytx-cycle-row')
  ) {
    consumeKey(evt);
    focused.click();
    return;
  }

  // Checkboxes do not toggle on Enter natively, so the click is issued here and the default suppressed to avoid a second activation.
  if (evt.keyCode === REMOTE_KEYS.ENTER.keyCode && focused && inPanel) {
    if (focused.matches(PANEL_FOCUSABLE_SELECTOR)) {
      consumeKey(evt);
      focused.click();
    }
  }
}

/** Registers the capture-phase focus trap and key handler (before YouTube's). */
export function initPanelKeys(): void {
  // Trap focus inside options panel when visible
  document.addEventListener(
    'focus',
    (e) => {
      const panel = panelState.panel;
      if (!panelState.visible || !panel) return;
      const target = e.target;
      const isSafeFocus = target instanceof Node && panel.contains(target);
      if (isSafeFocus) {
        if (target instanceof HTMLElement) panelState.lastSafeFocus = target;
      } else {
        e.stopPropagation();
        e.preventDefault();
        if (panelState.lastSafeFocus && panelState.lastSafeFocus.isConnected)
          panelState.lastSafeFocus.focus();
        else {
          const fallback =
            panel.querySelector<HTMLElement>('.ytx-tab-btn.active') ??
            panelFocusables()[0];
          if (fallback) fallback.focus();
          else panel.focus();
        }
      }
    },
    true
  );

  window.addEventListener('keydown', handlePanelNavKey, true);
}
