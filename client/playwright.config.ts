import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.browser.ts",
  workers: 2,
  fullyParallel: true,
  use: {
    baseURL: "http://127.0.0.1:4173",
    reducedMotion: "reduce",
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
  },
  webServer: {
    command:
      "vite build --mode test --outDir dist-browser && vite preview --outDir dist-browser --host 127.0.0.1 --port 4173 --strictPort",
    env: { VITE_API_BASE_URL: "/api/v1", VITE_APP_ENV: "test" },
    url: "http://127.0.0.1:4173",
  },
});
