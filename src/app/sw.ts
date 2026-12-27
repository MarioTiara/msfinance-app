import { defaultCache } from "@serwist/next/worker";
import {
  NetworkFirst,
  NetworkOnly,
  Serwist,
  type PrecacheEntry,
  type RuntimeCaching,
  type SerwistGlobalConfig,
} from "serwist";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

const isApiV1Request = ({ url }: { url: URL }): boolean =>
  url.pathname.startsWith("/api/v1/");

const apiCachingRules: RuntimeCaching[] = [
  {
    matcher: isApiV1Request,
    method: "POST",
    handler: new NetworkOnly(),
  },
  {
    matcher: isApiV1Request,
    method: "PUT",
    handler: new NetworkOnly(),
  },
  {
    matcher: isApiV1Request,
    method: "PATCH",
    handler: new NetworkOnly(),
  },
  {
    matcher: isApiV1Request,
    method: "DELETE",
    handler: new NetworkOnly(),
  },
  {
    matcher: isApiV1Request,
    method: "GET",
    handler: new NetworkFirst({
      cacheName: "msfinance-api-v1",
      networkTimeoutSeconds: 10,
    }),
  },
];

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [...apiCachingRules, ...defaultCache],
  fallbacks: {
    entries: [
      {
        url: "/offline",
        matcher({ request }) {
          return request.destination === "document";
        },
      },
    ],
  },
});

serwist.addEventListeners();
