// Native Cobalt reports the short model ("QNED86") while the official webOS app
// reports the full SKU ("65QNED86ASA.ATSFLJD"); Google files the sign-in under
// "Television" for the latter. Only the device-code request's `device_model`
// is rewritten, and only when the setup tool injected a full model.

/* eslint-disable @typescript-eslint/unbound-method -- the originals are always invoked with .call/.apply */
import { pushRing } from '../core/diag';
import { claimHook } from '../core/hook-once';
import {
  isSafeFullModel,
  loungeDeviceInfo,
  requestUrl,
  rewriteDeviceCodeBody,
  rewriteLoungeUrl
} from './device-model';

interface XhrWithUrl extends XMLHttpRequest {
  __ytxUrl?: string;
}

/** Keeps the deviceInfo of each lounge request the hook saw, to check from the debug port. */
function logLounge(via: string, url: string): void {
  const info = loungeDeviceInfo(url);
  if (info === undefined) return;
  pushRing('__ytxLounge', `${via} ${info}`, 6);
}

const isRequest = (value: unknown): value is Request =>
  typeof Request !== 'undefined' && value instanceof Request;

/**
 * Every patched call falls back to the page's own arguments if the rewrite
 * throws: a YT-X failure must never cost YouTube a request.
 */
function installDeviceModelHook(fullModel: string): void {
  if (!claimHook('device-model')) return;

  const proto = XMLHttpRequest.prototype;
  const nativeOpen = proto.open;
  const nativeSend = proto.send;
  proto.open = function open(
    this: XhrWithUrl,
    method: string,
    url: string | URL,
    ...rest: unknown[]
  ) {
    let target: string | URL = url;
    try {
      this.__ytxUrl = rewriteLoungeUrl(String(url), fullModel);
      target = this.__ytxUrl;
      logLounge('xhr', this.__ytxUrl);
    } catch {
      delete this.__ytxUrl;
    }
    return (nativeOpen as (...args: unknown[]) => void).call(
      this,
      method,
      target,
      ...rest
    );
  } as typeof proto.open;
  proto.send = function send(this: XhrWithUrl, body?: never) {
    let next: unknown;
    try {
      next = rewriteDeviceCodeBody(this.__ytxUrl ?? '', body, fullModel);
    } catch {
      next = body;
    }
    return nativeSend.call(this, next as never);
  };

  if (typeof window.fetch === 'function') {
    const nativeFetch = window.fetch;
    window.fetch = function fetchPatched(input, init) {
      let target: RequestInfo | URL = input;
      let options = init;
      try {
        const url = requestUrl(input);
        if (options && typeof options.body === 'string') {
          options = {
            ...options,
            body: rewriteDeviceCodeBody(url, options.body, fullModel) as string
          };
        }
        const rewritten = rewriteLoungeUrl(url, fullModel);
        if (rewritten !== url) {
          // A Request keeps its method, headers and body; a string or URL becomes the new string.
          target = isRequest(input) ? new Request(rewritten, input) : rewritten;
        }
        logLounge('fetch', rewritten);
      } catch {
        target = input;
        options = init;
      }
      return nativeFetch.call(this, target, options);
    };
  }
}

const injected = (globalThis as { __ytxFullModel?: unknown }).__ytxFullModel;
if (isSafeFullModel(injected)) installDeviceModelHook(injected);
