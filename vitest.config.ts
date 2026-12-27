import fs from "node:fs";
import path from "node:path";
import { defineConfig } from "vitest/config";

function loadTestEnvFile(): Record<string, string> {
  const envPath = path.resolve(__dirname, ".env.test");
  if (!fs.existsSync(envPath)) {
    return {};
  }

  const env: Record<string, string> = {};
  const content = fs.readFileSync(envPath, "utf8");

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    env[key] = value;
  }

  return env;
}

export default defineConfig({
  test: {
    environment: "node",
    env: loadTestEnvFile(),
    include: ["test/unit/**/*.test.ts", "test/integration/**/*.test.ts"],
    exclude: ["test/e2e/**", "node_modules/**", ".next/**"],
    passWithNoTests: false,
    fileParallelism: false,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
