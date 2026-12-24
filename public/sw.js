// Shows a call while no page of Tron is open. Newer versions of Safari do that by themselves, from the same words.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  const { notification = {}, app_badge: waiting } = event.data?.json() ?? {};
  const { title = "Tron", navigate, app_badge: _, ...options } = notification;
  const shown = self.registration.showNotification(title, { icon: "icon-192.png", ...options, data: navigate });
  event.waitUntil(Promise.all([shown, self.navigator.setAppBadge?.(Number(waiting) || 0).catch(() => {})]));
});

self.addEventListener("notificationclick", (event) => {
  const { notification } = event;
  notification.close();
  const address = notification.data ?? "/";
  const open = async () => {
    const [page] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (!page) return self.clients.openWindow(address);
    page.postMessage({ called: address });
    return page.focus();
  };
  event.waitUntil(open());
});
