import { randomBytes } from "node:crypto";
import { defineConfig } from "@playwright/test";

const local = "http://127.0.0.1:3100";
const value = process.env.BASE_URL;
if (!value) process.env.PLAYWRIGHT_SAMPLE_AUTOMATION_TOKEN ??= randomBytes(32).toString("hex");
const parsed = new URL(value ?? local);
if (parsed.origin !== (value ?? local) || (value && parsed.protocol !== "https:" && parsed.origin !== local)) {
  throw new Error("BASE_URL must be an exact HTTPS deployment origin or the local test origin");
}

const protectedPreview = parsed.protocol === "https:" && Boolean(process.env.VERCEL_AUTOMATION_BYPASS_SECRET);

export default defineConfig({
  testDir: "./e2e",
  workers: process.env.BASE_URL ? 2 : 1,
  timeout: 90_000,
  retries: process.env.CI === "true" ? 1 : 0,
  reporter: [["list"], ["html", { open: "never" }], ["json", { outputFile: "test-results/report.json" }]],
  // Network traces would include the authenticated deployment cookie.
  use: { baseURL: parsed.origin, trace: protectedPreview ? "off" : "retain-on-failure", serviceWorkers: "block" },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
    { name: "mobile", use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
  ],
  webServer: !value ? {
    command: "corepack pnpm dev --hostname 127.0.0.1 --port 3100",
    url: local, timeout: 90_000, reuseExistingServer: false,
    env: {
      VERCEL_ENV: "development", APP_ORIGIN: local, CI: "true",
      SAMPLE_SESSION_SECRET: randomBytes(32).toString("hex"),
      VERCEL_AUTOMATION_BYPASS_SECRET: process.env.PLAYWRIGHT_SAMPLE_AUTOMATION_TOKEN!,
    },
  } : undefined,
});
