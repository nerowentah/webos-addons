// Page-level toggles and the panel-care (burn-in / blooming) themes.

import {
  configAddChangeListener,
  configRead,
  type BoolKey,
  type PanelCareMode
} from '../config/config';
import {
  addTVSpecsChangeListener,
  resolvePanelCareMode
} from '../platform/tv-specs';

function initGlobalToggles(): void {
  // Toggles live on <html> because YouTube rewrites body.className on tab
  // navigation.
  // The rules they switch are in theme.css.
  const syncClass = (cls: string, key: BoolKey) =>
    document.documentElement.classList.toggle(cls, configRead(key));
  const CLASS_KEYS: Readonly<Record<string, BoolKey>> = {
    'ytx-hide-logo': 'hideLogo',
    'ytx-no-animations': 'disableAnimations'
  };
  for (const [cls, key] of Object.entries(CLASS_KEYS)) {
    syncClass(cls, key);
    configAddChangeListener(key, () => syncClass(cls, key));
  }
}

/**
 * The care mode, with 'auto' resolved, as one class on <html>
 * (`ytx-care-oled` / `ytx-care-qned`); every surface's care rules key off it
 * (ui.css, time-remaining.css), so the panel, toasts, badge and dialogs cannot
 * disagree, and an element created later needs nothing of its own.
 */
function applyPanelCareMode(mode: PanelCareMode): void {
  const resolved = resolvePanelCareMode(mode);
  const root = document.documentElement.classList;
  root.toggle('ytx-care-oled', resolved === 'oled');
  root.toggle('ytx-care-qned', resolved === 'qned');
}

/** Applies the toggles and the care mode now, and keeps them in sync. */
export function initPanelCare(): void {
  initGlobalToggles();

  applyPanelCareMode(configRead('panelCareMode'));
  configAddChangeListener('panelCareMode', (evt) =>
    applyPanelCareMode(evt.detail.newValue)
  );

  // 'auto' resolves against the UA model that tv-specs computes at startup, so
  // re-resolve whenever tv-specs updates.
  addTVSpecsChangeListener(() =>
    applyPanelCareMode(configRead('panelCareMode'))
  );
}
