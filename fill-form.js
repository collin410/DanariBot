const { chromium } = require('playwright');
const config = require('./config');

const contactUrl = 'https://hawksem.com/contact-us/';

async function tryFill(page, selector, value) {
  const field = page.locator(selector).first();

  if (await field.count()) {
    await field.fill(value).catch(() => {});
    return true;
  }

  return false;
}

(async () => {
  const browser = await chromium.launch({ headless: false });
  const page = await browser.newPage();

  await page.goto(contactUrl, { waitUntil: 'networkidle', timeout: 30000 });

  await tryFill(page, 'input[name*="first" i]', config.firstName);
  await tryFill(page, 'input[name*="last" i]', config.lastName);
  await tryFill(page, 'input[name*="email" i]', config.email);
  await tryFill(page, 'input[name*="company" i]', config.company);
  await tryFill(page, 'input[name*="website" i]', config.website);
  await page.selectOption(
  'select',
  { label: '$10,000 - $25,000' }
).catch(() => {});

  const message = `Hi HawkSEM,

Collin w/ Danari here (since 2009).

We source direct PPC search traffic at low cost w/ granular targeting (ZIP, device, browser, hour). Easy panel—managed or self-serve. Might complement your campaigns.

If we ran a free 10K click test on one of your client campaigns at no cost and no commitment, would that be worth a quick look?

Thanks,
~Collin`;

  await tryFill(page, 'textarea', message);

  await page.screenshot({ path: 'filled-form.png', fullPage: true });

  console.log('✅ Filled what I could. Screenshot saved as filled-form.png');

  await browser.close();
})();