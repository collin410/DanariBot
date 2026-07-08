const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: false });
  const page = await browser.newPage();

  await page.goto('https://www.google.com');

  console.log('Playwright is working');

  await page.waitForTimeout(5000);
  await browser.close();
})();

