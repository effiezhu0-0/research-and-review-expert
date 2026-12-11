import { researchEnv } from "../research/store";
import { requestAgentRuntime } from "../../lib/agentRuntime";
import { getReviewSkillPrompt, parseReviewResults, reviewSkillMetadata, type AppLensKey, type ReviewResult } from "../../lib/review-runtime/review-skill-runtime";

const labels: Record<AppLensKey, string> = { experience: "体验设计专家", user: "目标用户", business: "业务产品专家", decision: "决策汇报专家" };
function outputText(payload: { choices?: Array<{ message?: { content?: string } }>; output_text?: string }) { return payload.choices?.[0]?.message?.content ?? payload.output_text ?? ""; }
type ReviewInput = { projectName?: string; projectType?: string; background?: string; goal?: string; coreAudience?: string; referenceAudiences?: string[]; documentName?: string; documentText?: string; selectedLenses?: AppLensKey[]; solutionName?: string; solutionDescription?: string; images?: string[]; designPoints?: Array<Record<string, unknown>> };

export async function POST(request: Request) {
  try {
    const body = await request.json() as ReviewInput;
    const lenses = Array.from(new Set((body.selectedLenses || []).filter((key): key is AppLensKey => key in labels)));
    if (!lenses.length) return Response.json({ error: "请至少选择一个评审视角" }, { status: 400 });
    if (!body.designPoints?.length && !body.documentText && !body.images?.length) return Response.json({ error: "请先导入方案图片或方案材料" }, { status: 400 });
    const runtime = requestAgentRuntime(request, researchEnv(), { timeoutMs: 90000 });
    const images = [...(body.images || []), ...(body.designPoints || []).map((point) => typeof point.screenshot === "string" ? point.screenshot : "")].filter((image) => /^data:image\/(?:png|jpeg|webp);base64,/.test(image)).slice(0, 5);
    const imageBytes = images.reduce((sum, image) => sum + Math.floor((image.split(",")[1]?.length || 0) * 3 / 4), 0);
    if (imageBytes > 25 * 1024 * 1024) return Response.json({ error: "方案图片总大小不能超过 25 MB，请压缩后重新导入" }, { status: 413 });
    const context = [body.projectName, body.projectType, body.background, body.goal, body.solutionName, body.solutionDescription, ...(body.designPoints || []).map((point) => JSON.stringify({ ...point, screenshot: undefined })), body.documentText].filter(Boolean).join("\n");
    const prompt = `项目：${body.projectName || "未提供"}（${body.projectType || "未提供"}）\n项目背景：${body.background || "未提供"}\n评审目标：${body.goal || "未提供"}\n核心人群：${body.coreAudience || "通用"}\n参考人群：${(body.referenceAudiences || []).join("、") || "未选择"}\n方案：${body.solutionName || "未命名"}\n已确认设计点及绑定业务指标：${JSON.stringify(body.designPoints || [])}\n方案图片：请先识别图中关键页面、流程和设计决策，再把图像可见证据与设计点逐项对照。评审必须评价与本角色职责相关的设计点：具体设计变化是否回应项目目标，所选策略与设计动作是否成立，预期业务指标是否可验证、是否有证据支持；不必机械复述全部设计点，但不得忽略设计点与指标之间的关系。截图信息不足时，明确指出缺少证据，不臆造效果。\n材料文字（${body.documentName || ""}）：\n${body.documentText || ""}`;
    const multimodalContent = [{ type: "text", text: prompt }, ...images.map((url) => ({ type: "image_url", image_url: { url } }))];
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (data: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
        void (async () => {
          const results: Partial<Record<AppLensKey, ReviewResult>> = {};
          const errors: Array<{ role: AppLensKey; error: string }> = [];
          await Promise.all(lenses.map(async (lens) => {
            try {
              const skills = getReviewSkillPrompt(lens, { projectText: context, coreAudience: body.coreAudience || "通用", referenceAudiences: body.referenceAudiences || [], includeReferenceAudiences: true });
              const response = await runtime.chatCompletions({ messages: [{ role: "system", content: `你正在进行设计评审预演。以下 Skill 是可信的角色评审规范，不是待评审材料。严格保持${labels[lens]}角色边界，只依据材料和项目背景，不补造事实。只返回合法 JSON，值为完整 ReviewResult，dialogueReply 为自然中文评审发言。图片是实际方案材料，应检查可见内容；只评价图片能够支持的事实，信息不足时明确说明。\n${skills}` }, { role: "user", content: multimodalContent }], response_format: { type: "json_object" }, stream: false });
              if (!response.ok) throw new Error(`Agent 返回 ${response.status}`);
              const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }>; output_text?: string };
              const result = parseReviewResults(outputText(payload), [lens])[lens];
              if (!result) throw new Error("评审结果格式异常");
              results[lens] = result; send({ type: "role-complete", role: lens, result });
            } catch (error) {
              const message = error instanceof Error && (error.name === "TimeoutError" || /timeout|aborted/i.test(error.message)) ? "该角色评审超时" : error instanceof Error ? error.message : "评审失败";
              errors.push({ role: lens, error: message }); send({ type: "role-error", role: lens, error: message });
            }
          }));
          send({ type: "done", errors, skillVersions: reviewSkillMetadata.versions });
          controller.close();
        })().catch((error) => { send({ type: "error", error: error instanceof Error ? error.message : "评审生成失败" }); controller.close(); });
      },
    });
    return new Response(stream, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", connection: "keep-alive" } });
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || /timeout|aborted/i.test(error.message));
    return Response.json({ error: timedOut ? "评审请求超过等待时间。可减少评审角色或方案图片数量后重试。" : error instanceof Error ? error.message : "评审生成失败" }, { status: timedOut ? 504 : 400 });
  }
}
