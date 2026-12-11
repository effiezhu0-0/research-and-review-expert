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
