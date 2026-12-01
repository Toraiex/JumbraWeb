const { defineConfig } = require("@playwright/test");
module.exports = defineConfig({
  testDir: "./tests", workers: 1, timeout: 90000,
  use: {
    baseURL: process.env.E2E_URL || "http://127.0.0.1:3000",
    launchOptions: process.env.E2E_BROWSER ? {executablePath:process.env.E2E_BROWSER} : {},
    trace: "retain-on-failure"
  }
});
