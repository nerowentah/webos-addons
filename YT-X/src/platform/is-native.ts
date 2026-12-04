// How this copy of YT-X is running. Three builds share the code:
// - webOS UA web app (default):       isCobaltUa() false, isNativeBuild() false
// - Cobalt UA web app (`--env ua=cobalt`, tools/build/app-ua.ts):
//                                     isCobaltUa() true,  isNativeBuild() false
// - native Cobalt (tools/native/):    isCobaltUa() true,  isNativeBuild() true
// Build-time differences (SponsorBlock) use the `__YTX_SPONSORBLOCK__` define.

/**
 * True in the native Cobalt build, whose preload script sets `__ytxNative`
 * before anything else runs. The userscript under the Cobalt user agent
 * (isCobaltUa) is a webOS web app and does not set it, so the two are told
 * apart by the marker, not by the user agent.
 */
export function isNativeBuild(): boolean {
  return (
    typeof window !== 'undefined' &&
    (window as { __ytxNative?: unknown }).__ytxNative === true
  );
}

/** Whether this page was served to a Cobalt user agent: the `ua=cobalt` web build or the native one. */
export function isCobaltUa(
  userAgent: string = typeof navigator === 'undefined'
    ? ''
    : navigator.userAgent
): boolean {
  return /\bCobalt\//.test(userAgent);
}
