import { defineConfig } from '@playwright/test';

// Проверяем уже собранные страницы из dist/ (сначала npm run build).
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  fullyParallel: true, // CI делит тесты на 4 машины по одному тесту, а не по файлам (иначе тяжёлые файлы тянут 15 минут)
  retries: 0,
  workers: process.env.CI ? 3 : undefined, // у машины GitHub 4 ядра; 3 потока, чтобы WebGL не душил процессор
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { baseURL: 'http://localhost:4173', trace: 'retain-on-failure',
    // локально можно указать свой Chromium: PW_CHROMIUM=/opt/pw-browsers/chromium
    ...(process.env.PW_CHROMIUM && { launchOptions: { executablePath: process.env.PW_CHROMIUM } }) },
  webServer: { command: 'node tests/serve.mjs dist 4173', port: 4173, reuseExistingServer: true },
  projects: [
    { name: 'mobile', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } } },
  ],
});
