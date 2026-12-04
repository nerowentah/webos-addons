// The feature modules every build loads, in load order: the one list behind
// userScript.ts (webOS and Cobalt-UA web builds) and native-main.ts (native
// Cobalt build). What differs per build is passed in as slots, so each bundle
// contains only its own platform modules (an eager import is bundled whether or
// not it is ever called).
//
// Loaders use webpackMode "eager": the modules stay in the entry's own chunk and
// are only started by core/module-loader.ts, one at a time.

export type Loader = () => Promise<unknown>;

export interface ModuleEntry {
  /** The import path, as listed here; also the name `ytx-skip` takes. */
  name: string;
  load: Loader;
}

/** The modules only one build has, at the position each takes in the list. */
export interface PlatformModules {
  /** After hide-offers.css: platform style fixes. */
  styles: readonly ModuleEntry[];
  /** After playback-speed: browse-preview handling (the two players differ). */
  previews: readonly ModuleEntry[];
  /** Last: features only some builds carry (SponsorBlock). */
  extras: readonly ModuleEntry[];
}

export function featureModules(platform: PlatformModules): ModuleEntry[] {
  return [
    {
      name: './youtube/app_api/index',
      load: () => import(/* webpackMode: "eager" */ './youtube/app_api/index')
    },
    {
      name: './features/adblock/adblock',
      load: () =>
        import(/* webpackMode: "eager" */ './features/adblock/adblock')
    },
    {
      name: './youtube/hooks/json-stringify',
      load: () =>
        import(/* webpackMode: "eager" */ './youtube/hooks/json-stringify')
    },
    {
      name: './features/adblock/shorts',
      load: () => import(/* webpackMode: "eager" */ './features/adblock/shorts')
    },
    {
      name: './features/adblock/members-only',
      load: () =>
        import(/* webpackMode: "eager" */ './features/adblock/members-only')
    },
    {
      name: './ui/ui',
      load: () => import(/* webpackMode: "eager" */ './ui/ui')
    },
    {
      name: './styles/font-fix.css',
      load: () => import(/* webpackMode: "eager" */ './styles/font-fix.css')
    },
    {
      name: './features/adblock/thumbnail-quality',
      load: () =>
        import(
          /* webpackMode: "eager" */ './features/adblock/thumbnail-quality'
        )
    },
    {
      name: './platform/screensaver-fix',
      load: () =>
        import(/* webpackMode: "eager" */ './platform/screensaver-fix')
    },
    {
      name: './styles/hide-offers.css',
      load: () => import(/* webpackMode: "eager" */ './styles/hide-offers.css')
    },
    ...platform.styles,
    {
      name: './features/playback/video-quality',
      load: () =>
        import(/* webpackMode: "eager" */ './features/playback/video-quality')
    },
    {
      name: './youtube/mods/lang-settings-fix',
      load: () =>
        import(/* webpackMode: "eager" */ './youtube/mods/lang-settings-fix')
    },
    {
      name: './features/adblock/remove-endscreen',
      load: () =>
        import(/* webpackMode: "eager" */ './features/adblock/remove-endscreen')
    },
    {
      name: './features/playback/force-codec',
      load: () =>
        import(/* webpackMode: "eager" */ './features/playback/force-codec')
    },
    {
      name: './features/playback/playback-speed',
      load: () =>
        import(/* webpackMode: "eager" */ './features/playback/playback-speed')
    },
    ...platform.previews,
    {
      name: './features/keep-playing/keep-playing',
      load: () =>
        import(
          /* webpackMode: "eager" */ './features/keep-playing/keep-playing'
        )
    },
    {
      name: './platform/block-webos-cast',
      load: () =>
        import(/* webpackMode: "eager" */ './platform/block-webos-cast')
    },
    {
      name: './platform/close-on-exit',
      load: () => import(/* webpackMode: "eager" */ './platform/close-on-exit')
    },
    {
      name: './youtube/mods/auto-account-select',
      load: () =>
        import(/* webpackMode: "eager" */ './youtube/mods/auto-account-select')
    },
    {
      name: './ui/time-remaining',
      load: () => import(/* webpackMode: "eager" */ './ui/time-remaining')
    },
    {
      name: './features/keyboard-search/keyboard-search',
      load: () =>
        import(
          /* webpackMode: "eager" */ './features/keyboard-search/keyboard-search'
        )
    },
    ...platform.extras
  ];
}
