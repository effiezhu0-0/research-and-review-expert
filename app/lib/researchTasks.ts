import { personalIdentityHeaders } from "./personalIdentity";

export async function cancelResearchTask(taskId: string) {
  const response = await fetch(`/api/research/tasks/${encodeURIComponent(taskId)}`, {
    method: "DELETE",
    headers: personalIdentityHeaders(),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error || "取消采集失败，请稍后重试");
  }
}

export async function restartResearchTask(taskId: string, action: "resume" | "restart") {
  const response = await fetch(`/api/research/tasks/${encodeURIComponent(taskId)}`, {
    method: "POST",
    headers: { ...personalIdentityHeaders(), "content-type": "application/json" },
    body: JSON.stringify({ action }),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error || "采集未能启动，请稍后重试");
  }
}
