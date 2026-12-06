// UI entry point: wires the options panel, badge and themes together.
// The pieces live in panel-*.ts, badge.ts, panel-care.ts and options-panel.ts;
// the order below is the order their listeners register, which matters for
// capture-phase handlers competing with YouTube's.

import './ui.css';
import './theme.css';
import { addTVSpecsChangeListener } from '../platform/tv-specs';
import { initBadge } from './badge';
import { showOptionsPanel } from './panel-controller';
import { initPanelCare } from './panel-care';
import { initPanelKeys } from './panel-keys';
import { initTextScale } from './text-scale';
import { initOpenShortcut } from './shortcut';
import { initExitKeys } from '../core/exit-keys';
import { initExitDialogKeys } from './exit-dialog';
import { panelState } from './panel-state';

initPanelKeys();
initOpenShortcut();
// Before Back handling, so an open exit dialog owns every key.
initExitDialogKeys();
// After the panel's handler, so an open panel still consumes Back first.
initExitKeys();

initBadge(() => showOptionsPanel(!panelState.visible));

initPanelCare();
initTextScale();

// The panel's density follows the canvas, which a specs update may change.
addTVSpecsChangeListener(() => panelState.panel?.recalcDensity());
