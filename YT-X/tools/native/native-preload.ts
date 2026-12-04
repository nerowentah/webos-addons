// Builds the two native Cobalt scripts that tools/native/native.ts packages
// from the webpack output (dist/native/nativeEarly.js and nativeMain.js).
//
// adblockPreload.js runs before the YouTube document exists and carries only
// the response hooks (dist/native/nativeEarly.js): the full bundle cannot run
// there, its modules wait for YouTube objects. adblockMain.js is the full
// bundle, injected by Cobalt after load. The bundle's "automatic publicPath"
// lookup gets a fallback URL (only the webOS font asset uses it). Startup
// errors are kept in localStorage under `ytx-err` for the debug port: the log
// itself is TypeScript (src/core/diag.ts, started by src/native/preload-probe.ts);
// the wrappers here only add the marker and a last-resort catch.
//
// RF1705's runtime runs both scripts in every web module it starts (the splash
// screen and the debug console as well as the YouTube page: 37 runs for 13
// launches in one session), so each is wrapped to do nothing outside youtube.com;
// the splash and console pages are h5vcc-* / file: documents with no use for them.
const PUBLIC_PATH_THROW =
  'if(!e)throw new Error("Automatic publicPath is not supported in this browser")';
const PUBLIC_PATH_FALLBACK = 'if(!e)e="https://www.youtube.com/s/ytx/x"';

/** Wraps a script so it only runs in the YouTube page, not the runtime's own web modules. */
const ONLY_YOUTUBE = String.raw`location.protocol==='https:'&&/(^|\.)youtube\.com$/.test(location.hostname)`;

/**
 * The wrappers' last resort, outside the bundles: an error thrown while a bundle
 * evaluates goes to the error log the early bundle set up (src/core/diag.ts,
 * installed as window.__ytxPushError by src/native/preload-probe.ts), or
 * straight to localStorage when even that is missing.
 */
const TRAP = String.raw`catch(e){var m='T '+e+' '+(e&&e.stack||'').slice(0,400);if(typeof window.__ytxPushError==='function')window.__ytxPushError(m);else try{localStorage.setItem('ytx-err',JSON.stringify([m]))}catch(x){}}`;

/**
 * The early script: the native marker (before anything else, so even a bundle
 * that fails to parse leaves the build identifiable), the sign-in model, then
 * the hooks-only bundle, whose first module starts the error log.
 */
export function buildPreload(early: string, fullModel = ''): string {
  const model = fullModel
    ? `window.__ytxFullModel=${JSON.stringify(fullModel)};
`
    : '';
  return `if(${ONLY_YOUTUBE}){
window.__ytxNative=true;
${model}try{
${early}
}${TRAP}
}
`;
}

/** The late script: the full bundle with the publicPath fallback. */
export function buildMain(bundle: string): string {
  if (bundle.split(PUBLIC_PATH_THROW).length !== 2) {
    throw new Error('expected exactly one automatic-publicPath throw');
  }
  const patched = bundle.replace(PUBLIC_PATH_THROW, PUBLIC_PATH_FALLBACK);
  return `if(${ONLY_YOUTUBE}){
try{
${patched}
}${TRAP}
}
`;
}
