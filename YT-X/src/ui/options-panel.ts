// Builds the options panel element: tab menu, lazily-built pages, density
// relayout. Behaviour on close is injected, so this module never imports the
// controller that creates it.

import {
  panelCareModes,
  playbackSpeedModes,
  textScaleModes
} from '../config/config';
import { PANEL, SPONSOR_POPUP } from '../config/ui-text';
import { isNativeBuild } from '../platform/is-native';
import { turnOffScreen } from '../platform/screen-off';
import { SEGMENT_CATEGORIES } from '../features/sponsorblock/categories';
import {
  createActionRow,
  createCycleControl,
  createConfigCheckbox,
  createSection,
  createVideoCodecControl,
  syncConfigCheckboxes
} from './controls';
import { PAGE_IDS, PANEL_TITLE_ID, pageAttrs, tabAttrs } from './a11y';
import { createElement } from './dom';
import type { OptionsPanel } from './panel-state';

/**
 * Whether SponsorBlock ships in this build. native-main.ts never loads it, so a
 * native package built from a webOS-UA dist/ must not offer its settings either.
 */
const SPONSORBLOCK_AVAILABLE = __YTX_SPONSORBLOCK__ && !isNativeBuild();

export function createOptionsPanel(onClose: () => void): OptionsPanel {
  const elmContainer: OptionsPanel = Object.assign(
    createElement('div', {
      class: 'ytx-ui-container',
      style: { display: 'none' },
      tabIndex: 0,
      role: 'dialog',
      // The focus trap in panel-keys.ts and Back-to-close make this truthful;
      // the app root is deliberately not aria-hidden (it would fight YouTube's focus engine).
      'aria-modal': 'true',
      // Back, Escape and Backspace close it from panel-keys.ts's capture handler.
      'aria-labelledby': PANEL_TITLE_ID
    }),
    {
      activePage: 0,
      // Replaced below, once the page machinery they close over exists.
      ensurePage: (_index: number): void => {},
      buildDeferredPages: (): void => {},
      recalcDensity: (): void => {}
    }
  );

  let activePage = 0;
  // Page elements by tab index: Main, UI, System, Privacy, Adblock.
  const pages: (HTMLElement | undefined)[] = [];

  const tabMenu = createElement('div', {
    class: 'ytx-tab-menu',
    role: 'tablist',
    'aria-orientation': 'horizontal',
    'aria-label': PANEL.tabsLabel,
    events: {
      mouseleave: () => {
        const activeTabBtn = tabBtns[activePage];
        if (
          activeTabBtn &&
          document.activeElement &&
          document.activeElement.classList.contains('ytx-tab-btn')
        ) {
          activeTabBtn.focus();
        }
      }
    }
  });
  const tabs = PANEL.tabs;
  const tabBtns = tabs.map((name, index) =>
    createElement('button', {
      class: index === 0 ? 'ytx-tab-btn active' : 'ytx-tab-btn',
      text: name,
      tabIndex: 0,
      ...tabAttrs(index, index === 0),
      events: {
        click: () => setActivePage(index),
        mouseenter: (e) => {
          if (e.target instanceof HTMLElement) e.target.focus();
        }
      }
    })
  );
  tabBtns.forEach((btn) => {
    tabMenu.appendChild(btn);
  });

  const focusSelectors = [
    'input',
    '.ytx-cycle-row, input',
    '.ytx-cycle-row, input',
    'input',
    '.ytx-cycle-row, input'
  ];

  const setActivePage = (pageIndex: number) => {
    syncConfigCheckboxes();
    if (pageIndex === activePage) return;
    ensurePage(pageIndex);

    const previous = pages[activePage];
    if (previous) previous.style.display = 'none';
    tabBtns[activePage]?.classList.remove('active');
    tabBtns[activePage]?.setAttribute('aria-selected', 'false');

    activePage = elmContainer.activePage = pageIndex;
    const page = pages[activePage];
    if (page) page.style.display = 'block';
    tabBtns[activePage]?.classList.add('active');
    tabBtns[activePage]?.setAttribute('aria-selected', 'true');

    const activeEl = document.activeElement;
    const isTabFocused = activeEl && activeEl.classList.contains('ytx-tab-btn');

    if (!isTabFocused) {
      const focusTarget = page?.querySelector<HTMLElement>(
        focusSelectors[activePage] ?? 'input'
      );
      if (focusTarget) focusTarget.focus();
    }

    recalcDensity();
  };

  const elmHeading = createElement(
    'h1',
    {},
    createElement('span', { id: PANEL_TITLE_ID, text: PANEL.heading })
  );
  elmContainer.appendChild(elmHeading);

  const elmClose = createElement('button', {
    class: 'ytx-close-btn',
    text: PANEL.closeGlyph,
    tabIndex: 0,
    'aria-label': PANEL.closeLabel,
    events: {
      click: () => onClose()
    }
  });
  elmContainer.appendChild(elmClose);
  elmContainer.appendChild(tabMenu);

  /** Creates page `index` holding `sections` and adds it to the panel; only the first page starts visible. */
  const makePage = (index: number, sections: HTMLElement[]): void => {
    const page = createElement('div', {
      class: 'ytx-settings-page',
      id: PAGE_IDS[index] ?? '',
      ...pageAttrs(index),
      ...(index === 0 ? {} : { style: { display: 'none' } })
    });
    for (const section of sections) page.appendChild(section);
    pages[index] = page;
    elmContainer.appendChild(page);
  };

  makePage(0, [
    createSection(
      PANEL.sections.videoPlayer,
      [
        createConfigCheckbox('forceHighResVideo'),
        createConfigCheckbox('showQualityOnStart'),
        createConfigCheckbox('showTimeRemaining'),
        createConfigCheckbox('loadRowsAhead'),
        createVideoCodecControl(),
        createCycleControl('playbackSpeed', playbackSpeedModes),
        createConfigCheckbox('keepPlaying')
      ],
      true
    )
  ]);

  // Remaining pages build off the critical path, one per animation frame; setActivePage() forces a synchronous build if reached first.
  const pageBuilders: ((() => void) | null)[] = [
    null,
    function buildUITweaksPage() {
      makePage(1, [
        createSection(
          PANEL.sections.playerUiTweaks,
          [
            createConfigCheckbox('pointerSettingsButton'),
            createConfigCheckbox('keyboardSearch'),
            createConfigCheckbox('disableAnimations'),
            createCycleControl('uiTextScale', textScaleModes),
            createConfigCheckbox('autoAccountSelect'),
            createConfigCheckbox('disableAutoCaptions'),
            createConfigCheckbox('hideLogo'),
            createConfigCheckbox('removeShorts'),
            createConfigCheckbox('removeMembersOnly'),
            createConfigCheckbox('removeLiveVideos'),
            createConfigCheckbox('removeUpcomingVideos'),
            createConfigCheckbox('removeTopLiveGames'),
            createConfigCheckbox('removeMostRelevant'),
            createConfigCheckbox('removeEndscreen')
          ],
          true
        )
      ]);
    },
    function buildSystemPage() {
      makePage(2, [
        createSection(PANEL.sections.system, [
          createConfigCheckbox('blockWebosCast'),
          createCycleControl('panelCareMode', panelCareModes),
          // Every build can black the screen; the Luna route only changes how.
          createActionRow(PANEL.screenOff, () => {
            onClose();
            turnOffScreen();
          })
        ])
      ]);
    },
    function buildPrivacyPage() {
      makePage(3, [
        createSection(PANEL.sections.privacy, [
          createConfigCheckbox('keepPlaybackTracking'),
          createConfigCheckbox('enableTrackingBlock')
        ])
      ]);
    },
    function buildSponsorPage() {
      makePage(4, [
        createSection(PANEL.sections.adBlocking, [
          createConfigCheckbox('enableAdBlock'),
          ...(SPONSORBLOCK_AVAILABLE
            ? [createConfigCheckbox('enableSponsorBlock')]
            : [])
        ]),
        // Cobalt builds carry no SponsorBlock (the page CSP blocks its servers).
        ...(SPONSORBLOCK_AVAILABLE
          ? [
              createSection(
                SPONSOR_POPUP.sectionTitle,
                [
                  ...SEGMENT_CATEGORIES.map((c) =>
                    createConfigCheckbox(c.configKey)
                  ),
                  createConfigCheckbox('enableMutedSegments'),
                  createConfigCheckbox('sbPeriodicRefresh'),
                  createConfigCheckbox('skipSegmentsOnce')
                ],
                true,
                SPONSOR_POPUP.attribution
              )
            ]
          : [])
      ]);
    }
  ];

  const ensurePage = (index: number) => {
    const build = pageBuilders[index];
    if (!build) return;
    pageBuilders[index] = null;
    build();
    if (index === activePage) recalcDensity();
  };
  elmContainer.ensurePage = ensurePage;

  elmContainer.buildDeferredPages = () => {
    let index = 1;
    const step = () => {
      while (index < pageBuilders.length && !pageBuilders[index]) index++;
      if (index >= pageBuilders.length) return;
      ensurePage(index++);
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };

  // Row count varies with the config surface, so density is trimmed only when the visible page actually overflows.
  const recalcDensity = () => {
    if (elmContainer.style.display === 'none') return;
    const page = pages[activePage];
    if (!page || page.style.display === 'none') return;
    elmContainer.classList.toggle(
      'ytx-panel-compact',
      page.scrollHeight > page.clientHeight + 1
    );
    // Overflowing grids step down 3 -> 2 -> 1 columns; each scrollWidth read forces layout, so the previous class is measured before the next.
    elmContainer.classList.remove('ytx-grid-col-2', 'ytx-grid-stack');
    if (page.scrollWidth > page.clientWidth + 1) {
      elmContainer.classList.add('ytx-grid-col-2');
      if (page.scrollWidth > page.clientWidth + 1) {
        elmContainer.classList.add('ytx-grid-stack');
      }
    }
  };
  elmContainer.recalcDensity = recalcDensity;

  const version = createElement('div');
  version.className = 'ytx-ui-version';
  version.textContent = [`v${__YTX_VERSION__}`, __YTX_OWNER__, __YTX_GITSHA__]
    .filter(Boolean)
    .join(' · ');
  elmContainer.appendChild(version);

  return elmContainer;
}
