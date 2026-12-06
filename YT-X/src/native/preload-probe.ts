// The first module of the native early bundle (native-early.ts), so it runs
// before any other YT-X code on the page: records that the preload ran (for the
// debug port), starts a fresh error log, and starts the persistent log with its
// error trap (core/lifecycle-log.ts). The `__ytxNative` marker itself is set by
// the wrapper tools/native/native-preload.ts writes, so even a bundle that fails
// to parse leaves the build identifiable.
import { pushError, resetErrors, scrubText, storageSet } from '../core/diag';
import { startLifecycleLog } from '../core/lifecycle-log';

interface PreloadHost {
  __ytxPreloadExecuted?: boolean;
  __ytxPreloadInfo?: { at: number; href: string };
  __ytxPushError?: (entry: string) => void;
}

const host = window as unknown as PreloadHost;
host.__ytxPreloadExecuted = true;
host.__ytxPreloadInfo = { at: Date.now(), href: scrubText(location.href) };
// Storage may be unavailable; the window fields remain.
storageSet('ytx-preload-probe', JSON.stringify(host.__ytxPreloadInfo));

resetErrors();
// For the wrappers' outer try/catch, which sits outside every bundle.
host.__ytxPushError = pushError;

startLifecycleLog();
