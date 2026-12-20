export function remoteAddress(raw: string) {
  const value = raw.trim().replace(/^ws(s?):\/\//i, "http$1://");
  if (!value) return "";
  try {
    const u = new URL(value.includes("://") ? value : "http://" + value);
    if (
      !["http:", "https:"].includes(u.protocol) ||
      !u.host ||
      u.username ||
      u.password ||
      u.search ||
      u.hash ||
      !["/", "/ws", "/ws/"].includes(u.pathname)
    )
      return "";
    return u.origin;
  } catch {
    return "";
  }
}
