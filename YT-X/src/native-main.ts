// The native Cobalt build's full bundle, injected by Cobalt after load
// (the early hooks come from native-early.ts). The module list is shared with
// the web builds (modules.ts); only the slots below differ.
import './platform/cobalt-polyfills';
import { listenForRelaunch, loadModules } from './core/module-loader';
import { featureModules } from './modules';

listenForRelaunch();

loadModules(
  featureModules({
    styles: [],
    // Cobalt's player composes the preview; only page-side repairs are needed.
    previews: [
      {
        name: './features/playback/native-previews',
        load: () =>
          import(
            /* webpackMode: "eager" */ './features/playback/native-previews'
          )
      }
    ],
    // No SponsorBlock: the Cobalt page CSP blocks its servers.
    extras: []
  })
);
