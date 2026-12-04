// The web app's bundle (webOS UA and Cobalt UA builds; tools/build/app-ua.ts).
// The module list is shared with the native build (modules.ts); only the slots
// below differ.
import './platform/cobalt-polyfills';
import { startLifecycleLog } from './core/lifecycle-log';
import { listenForRelaunch, loadModules } from './core/module-loader';
import { featureModules } from './modules';

startLifecycleLog();
listenForRelaunch();

loadModules(
  featureModules({
    // The webOS browser's video plane cannot compose a browse preview.
    styles: [
      {
        name: './styles/inline-preview-fix.css',
        load: () =>
          import(/* webpackMode: "eager" */ './styles/inline-preview-fix.css')
      }
    ],
    previews: [
      {
        name: './features/playback/previews',
        load: () =>
          import(/* webpackMode: "eager" */ './features/playback/previews')
      }
    ],
    // Cobalt builds drop SponsorBlock: the page CSP there blocks its servers.
    // A constant condition, so webpack leaves the module out of those bundles.
    extras: __YTX_SPONSORBLOCK__
      ? [
          {
            name: './features/sponsorblock/sponsorblock',
            load: () =>
              import(
                /* webpackMode: "eager" */ './features/sponsorblock/sponsorblock'
              )
          }
        ]
      : []
  })
);
