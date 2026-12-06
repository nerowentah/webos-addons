// A window.fetch wrapper that announces each request, so a listener can cancel
// it. Installed on first use (getInstance), so a build without a listener
// (native: block-webos-cast.ts is web-only) never wraps fetch.

import {
  CustomEventTarget,
  TypedCustomEvent
} from '../../core/custom-event-target';

interface StringConvertible {
  toString(): string;
}

type FetchTarget = Request | StringConvertible;

let registry: FetchRegistry | null = null;

interface RequestInfo {
  url: URL;
  resource: FetchTarget;
  init?: RequestInit | undefined;
}

interface EventMap {
  // preventDefault() cancels the fetch.
  request: CustomEvent<RequestInfo>;
}

const isRequest = (value: unknown): value is Request =>
  typeof Request !== 'undefined' && value instanceof Request;

export class FetchRegistry extends CustomEventTarget<EventMap> {
  #originalFetch: typeof fetch;

  private constructor() {
    super();

    this.#originalFetch = window.fetch.bind(window);
    window.fetch = this.#customFetch;
  }

  #customFetch = (resource: FetchTarget, init?: RequestInit) => {
    const url = new URL(
      isRequest(resource) ? resource.url : resource.toString(),
      document.location.href
    );

    // Media segments dominate fetch traffic and no listener acts on them; skip the event so buffer refills pay nothing extra.
    const media =
      url.hostname.endsWith('.googlevideo.com') ||
      url.pathname === '/videoplayback';
    if (
      !media &&
      !this.dispatchEvent(
        new TypedCustomEvent('request', {
          detail: { url, resource, init },
          cancelable: true
        })
      )
    ) {
      return Promise.reject(new TypeError('Failed to fetch'));
    }

    // @ts-expect-error FetchTarget (StringConvertible) is wider than fetch's input signature.
    return this.#originalFetch(resource, init);
  };

  static getInstance() {
    if (!registry) {
      registry = new FetchRegistry();
    }
    return registry;
  }
}
