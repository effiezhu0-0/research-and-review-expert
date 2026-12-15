// Only the explicitly supported JD intranet gateway is allowed over HTTP,
// and only when the dashboard is running in local development mode.
export function isLocalDashboard(url) {
  try { return ["localhost","127.0.0.1","[::1]"].includes(new URL(url).hostname); }
  catch { return false; }
}
export function validatePersonalApiUrl(value, allowLocalGateway = false) {
  let url;
  try { url = new URL(String(value).trim()); }
  catch { throw new Error("请输入有效的 AI 服务地址"); }
  if (url.username || url.password || url.hash || url.search) throw new Error("AI 服务地址不能包含账号、密码、查询参数或片段");
  if (allowLocalGateway && url.protocol === "http:" && url.hostname === "llm-gw.jd.local" && !url.port && /^\/v1(?:\/chat\/completions)?\/?$/.test(url.pathname)) return url;
  if (url.protocol !== "https:" || ["localhost","127.0.0.1","[::1]"].includes(url.hostname)) throw new Error("个人 AI 地址仅支持 HTTPS 公网接口；本地看板支持指定京东 HTTP 内网网关");
  return url;
}
