import vinext from "vinext";
import { existsSync, readFileSync } from "node:fs";
import { defineConfig } from "vite";
import hostingConfig from "./.openai/hosting.json";
import { sites } from "./build/sites-vite-plugin";
import { collectorDownload } from "./build/collector-download";

const SITE_CREATOR_PLACEHOLDER_DATABASE_ID =
  "00000000-0000-4000-8000-000000000000";

const { d1, r2 } = hostingConfig;

// macOS Seatbelt blocks FSEvents, so Codex previews need polling for HMR.
const isCodexSeatbeltSandbox = process.env.CODEX_SANDBOX === "seatbelt";

const localBindingConfig = {
  main: "./worker/index.ts",
  compatibility_flags: ["nodejs_compat"],
  d1_databases: d1
    ? [
        {
          binding: d1,
          database_name: "site-creator-d1",
          database_id: SITE_CREATOR_PLACEHOLDER_DATABASE_ID,
        },
      ]
    : [],
  r2_buckets: r2
    ? [
        {
          binding: r2,
          bucket_name: "site-creator-r2",
        },
      ]
    : [],
  vars: {
    AGENT_API_BASE: process.env.AGENT_API_BASE || "",
    AGENT_API_KEY: "",
    AGENT_MODEL: process.env.AGENT_MODEL || "",
    AGENT_TIMEOUT_MS: process.env.AGENT_TIMEOUT_MS || "45000",
  },
};

export default defineConfig(async ({ command }) => {
  const recoveryFile = new URL("./.design-lab/joy-project-recovery.json", import.meta.url);
  const localProjectRecovery = command === "serve" && existsSync(recoveryFile)
    ? JSON.parse(readFileSync(recoveryFile, "utf8"))
    : null;
  // Keep Wrangler and Miniflare state project-local. These are non-secret tool
  // settings; application environment belongs in ignored `.env*` files.
  process.env.WRANGLER_WRITE_LOGS ??= "false";
  process.env.WRANGLER_LOG_PATH ??= ".wrangler/logs";
  process.env.MINIFLARE_REGISTRY_PATH ??= ".wrangler/registry";

  // Wrangler snapshots its log path while the Cloudflare plugin is imported.
  const { cloudflare } = await import("@cloudflare/vite-plugin");
  const runtimeBindingConfig = {
    ...localBindingConfig,
    vars: {
      ...localBindingConfig.vars,
      // Development can read the ignored local .env; production must use a
      // Cloudflare Secret named AGENT_API_KEY instead of bundling a credential.
      AGENT_API_KEY: command === "serve" ? process.env.AGENT_API_KEY || "" : "",
      DESIGN_LAB_LOCAL_AUTH: command === "serve" ? "true" : "false",
      DESIGN_LAB_AUTH_PROVIDER: process.env.DESIGN_LAB_AUTH_PROVIDER || "",
    },
  };

  return {
    define: { __LOCAL_PROJECT_RECOVERY__: JSON.stringify(localProjectRecovery) },
    server: isCodexSeatbeltSandbox
      ? { watch: { useFsEvents: false, usePolling: true } }
      : undefined,
    plugins: [
      collectorDownload(),
      vinext(),
      sites(),
      cloudflare({
        viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
        config: runtimeBindingConfig,
      }),
    ],
  };
});
