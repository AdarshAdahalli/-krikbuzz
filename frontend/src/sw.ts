/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { NetworkOnly, StaleWhileRevalidate } from 'workbox-strategies';

declare let self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();

// Precache static build shell only (HTML/JS/CSS/icons/manifest).
precacheAndRoute(self.__WB_MANIFEST);

// SPA offline fallback: serve precached index.html for client-side routes (never /api or /ws).
const appShellHandler = createHandlerBoundToURL('/index.html');
registerRoute(
  new NavigationRoute(appShellHandler, {
    denylist: [/^\/api\//, /^\/ws/],
  }),
);

// Strictly NEVER cache API responses, auth tokens, predictions, chat, push, or WebSocket endpoints.
registerRoute(({ url }) => url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws'), new NetworkOnly());

// Cache static Google Fonts / images gracefully if encountered.
registerRoute(
  ({ request }) => request.destination === 'image' || request.destination === 'font',
  new StaleWhileRevalidate({ cacheName: 'krikbuzz-static-assets-v1' }),
);

interface WicketPushData {
  title?: string;
  body?: string;
  url?: string;
  tag?: string;
}

self.addEventListener('push', (event: PushEvent) => {
  let payload: WicketPushData = {};
  if (event.data) {
    try {
      payload = event.data.json() as WicketPushData;
    } catch {
      payload = { body: event.data.text() };
    }
  }

  const title = payload.title ?? 'Krikbuzz Live — Wicket!';
  const options: NotificationOptions = {
    body: payload.body ?? 'A wicket has fallen in the live match.',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: payload.tag ?? 'krikbuzz-wicket',
    data: {
      url: payload.url ?? '/match/demo',
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event: NotificationEvent) => {
  event.notification.close();
  const targetUrl =
    typeof event.notification.data?.url === 'string'
      ? event.notification.data.url
      : '/match/demo';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if ('focus' in client) {
          client.navigate(targetUrl).catch(() => {});
          return client.focus();
        }
      }
      return self.clients.openWindow(targetUrl);
    }),
  );
});
