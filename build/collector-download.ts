import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import type { Plugin } from "vite";

const filename = "design-lab-collector-macos-arm64.zip";
const route = "/downloads/" + filename;

/** Serve the local installer directly from Node, not the Worker asset runtime. */
export function collectorDownload(): Plugin {
  return {
    name: "design-lab-collector-download",
    apply: "serve",
    enforce: "pre",
    configureServer(server) {
      const path = resolve(server.config.root, "public", "downloads", filename);
      server.middlewares.use(async (req, res, next) => {
        if (req.url?.split("?")[0] !== route) return next();
        if (req.method !== "GET" && req.method !== "HEAD") {
          res.writeHead(405, { Allow: "GET, HEAD" }).end();
          return;
        }
        try {
          const file = await stat(path);
          if (!file.isFile()) throw new Error("not a file");
          res.writeHead(200, {
            "Content-Type": "application/zip",
            "Content-Disposition": `attachment; filename="${filename}"`,
            "Content-Length": file.size,
            "Cache-Control": "no-store",
          });
          if (req.method === "HEAD") return res.end();
          const stream = createReadStream(path);
          res.on("close", () => stream.destroy());
          stream.on("error", () => res.destroy());
          stream.pipe(res);
        } catch {
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("采集助手安装包不存在，请先运行 npm run collector:package。");
        }
      });
    },
  };
}
