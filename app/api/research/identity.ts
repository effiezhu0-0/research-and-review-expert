import { researchEnv } from "./store";
import { getChatGPTUser } from "../../chatgpt-auth";

export type ResearchOwner = { id: string; name: string };

export async function researchOwner(request: Request): Promise<ResearchOwner> {
  const env = researchEnv();
  const user = env.DESIGN_LAB_AUTH_PROVIDER === "chatgpt" ? await getChatGPTUser() : null;
  if (user) return { id: `chatgpt:${user.email}`, name: user.displayName };
  // ERP adapter will resolve verified identity here; never trust a client ERP header.
  const host = new URL(request.url).hostname;
  if (env.DESIGN_LAB_LOCAL_AUTH !== "true" || !["localhost", "127.0.0.1", "[::1]"].includes(host)) throw new Error("请先通过部署平台完成身份认证");
  const deviceId = (request.headers.get("x-design-lab-device-id") || request.headers.get("cookie")?.match(/(?:^|; )design_lab_device=([^;]+)/)?.[1])?.trim();
  const deviceName = request.headers.get("x-design-lab-device-name")?.trim();
  if (!deviceId || !/^device:[a-z0-9-]{8,80}$/i.test(deviceId)) {
    throw new Error("无法识别当前使用者，请刷新页面后重试");
  }
  return { id: deviceId, name: (deviceName || "当前使用者").slice(0, 80) };
}

export async function tokenHash(token: string) {
  const bytes = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((part) => part.toString(16).padStart(2, "0")).join("");
}
