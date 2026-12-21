import { session } from "electron";

/** A site shown in a pane gets no camera, microphone, location, notifications or clipboard contents. Electron would grant them all unasked. */
const FOR_SITES = new Set(["clipboard-sanitized-write", "fullscreen"]);

export function limitWebPages() {
  const { defaultSession } = session;
  defaultSession.setPermissionRequestHandler((_page, permission, answer, { isMainFrame }) => answer(isMainFrame || FOR_SITES.has(permission)));
  defaultSession.setPermissionCheckHandler((_page, permission, _origin, { isMainFrame }) => isMainFrame || FOR_SITES.has(permission));
}
