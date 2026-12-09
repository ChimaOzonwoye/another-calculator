import { defineConfig } from "@playwright/test";

export default defineConfig({
    testDir: "tests/e2e",
    use: {
        baseURL: "http://127.0.0.1:4173/",
        serviceWorkers: "block",
        launchOptions: { executablePath: process.env.CHROME_PATH },
    },
    webServer: {
        command: "python3 -m http.server 4173 --bind 127.0.0.1",
        url: "http://127.0.0.1:4173/",
        stderr: "ignore",
        reuseExistingServer: !process.env.CI,
    },
});
