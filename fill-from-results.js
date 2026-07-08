const { chromium } = require('playwright');
const fs = require('fs');
const { parse } = require('csv-parse/sync');
const config = require('./config');

const rows = parse(fs.readFileSync('contact-results.csv'), {
  columns: true,
  skip_empty_lines: true
});

const history = parse(fs.readFileSync('prospect-history.csv'), {
  columns: true,
  skip_empty_lines: true
});

async function safeFill(locator, value) {
  try {
    if (!(await locator.count())) return false;

    const field = locator.first();
    if (!(await field.isVisible().catch(() => false))) return false;

    const current = await field.inputValue().catch(() => '');
    if (current && current.trim().length > 0) return false;

    await field.fill(value);
    return true;
  } catch {
    return false;
  }
}

async function tryFill(page, selector, value) {
  return safeFill(page.locator(selector), value);
}

async function tryFillByLabel(page, label, value) {
  return safeFill(page.getByLabel(label, { exact: false }), value);
}

function shouldSkipCompany(companyName) {
  const record = history.find(
    item => item.company.toLowerCase() === companyName.toLowerCase()
  );

  if (!record || !record.next_eligible) return false;

  const today = new Date();
  const nextEligible = new Date(record.next_eligible);

  if (today < nextEligible) {
    console.log(`⏭ Skipping ${companyName}`);
    console.log(`   Last contacted: ${record.last_contacted}`);
    console.log(`   Next eligible: ${record.next_eligible}`);
    return true;
  }

  return false;
}

function createMessage(companyName) {
  return `Hi ${companyName},

Collin w/ Danari here (since 2009).

We source direct PPC search traffic at low cost w/ granular targeting (ZIP, device, browser, hour). Easy panel—managed or self-serve. Might complement your campaigns.

If we ran a free 10K click test on one of your client campaigns at no cost and no commitment, would that be worth a quick look?

Thanks,
~Collin`;
}

(async () => {
  const browser = await chromium.launch({ headless: false });

  for (const row of rows) {
    if (shouldSkipCompany(row.company)) continue;

    if (!row.contact_page || row.status !== 'found') {
      console.log(`Skipping ${row.company}`);
      continue;
    }

    const page = await browser.newPage();

    console.log(`Opening ${row.company}: ${row.contact_page}`);

    try {
      await page.goto(row.contact_page, {
        waitUntil: 'domcontentloaded',
        timeout: 60000
      });

      const fullName = `${config.firstName} ${config.lastName}`;
      const message = createMessage(row.company);

      // First name
      await tryFillByLabel(page, 'First Name', config.firstName);
      await tryFill(page, 'input[name*="first" i]', config.firstName);
      await tryFill(page, 'input[placeholder*="first" i]', config.firstName);

      // Last name
      await tryFillByLabel(page, 'Last Name', config.lastName);
      await tryFill(page, 'input[name*="last" i]', config.lastName);
      await tryFill(page, 'input[placeholder*="last" i]', config.lastName);

      // Full name only when the field is truly full name / your name
      await tryFillByLabel(page, 'Full Name', fullName);
      await tryFillByLabel(page, 'Your Name', fullName);
      await tryFill(page, 'input[name*="full" i]', fullName);
      await tryFill(page, 'input[placeholder*="full" i]', fullName);
      await tryFill(page, 'input[placeholder*="your name" i]', fullName);

      // Email
      await tryFillByLabel(page, 'Email', config.email);
      await tryFill(page, 'input[type="email"]', config.email);
      await tryFill(page, 'input[name*="email" i]', config.email);
      await tryFill(page, 'input[placeholder*="email" i]', config.email);

      // Phone
      await tryFillByLabel(page, 'Phone', config.phone);
      await tryFillByLabel(page, 'Cell Phone', config.phone);
      await tryFill(page, 'input[type="tel"]', config.phone);
      await tryFill(page, 'input[name*="phone" i]', config.phone);
      await tryFill(page, 'input[placeholder*="phone" i]', config.phone);

      // Company
      await tryFillByLabel(page, 'Company', config.company);
      await tryFillByLabel(page, 'Company Name', config.company);
      await tryFillByLabel(page, 'Organization', config.company);
      await tryFill(page, 'input[name*="company" i]', config.company);
      await tryFill(page, 'input[name*="organization" i]', config.company);
      await tryFill(page, 'input[placeholder*="company" i]', config.company);
      await tryFill(page, 'input[placeholder*="organization" i]', config.company);

      // Website
      await tryFillByLabel(page, 'Website', config.website);
      await tryFillByLabel(page, 'Website URL', config.website);
      await tryFillByLabel(page, 'Business URL', config.website);
      await tryFill(page, 'input[name*="website" i]', config.website);
      await tryFill(page, 'input[name*="url" i]', config.website);
      await tryFill(page, 'input[placeholder*="website" i]', config.website);
      await tryFill(page, 'input[placeholder*="url" i]', config.website);

      // Dropdowns - pick first real option when possible
      await page.locator('select').first().selectOption({ index: 1 }).catch(() => {});
      await page.locator('select').nth(1).selectOption({ index: 1 }).catch(() => {});

      // Message
      await tryFillByLabel(page, 'Message', message);
      await tryFillByLabel(page, 'Comments', message);
      await tryFillByLabel(page, 'More Information', message);
      await tryFillByLabel(page, 'How Can We Help You', message);
      await tryFill(page, 'textarea', message);
      await tryFill(page, '[contenteditable="true"]', message);
      await tryFill(page, 'div[role="textbox"]', message);
      await tryFill(page, '[placeholder*="help" i]', message);
      await tryFill(page, '[placeholder*="message" i]', message);
      await tryFill(page, '[placeholder*="information" i]', message);
      await tryFill(page, '[placeholder*="comments" i]', message);
      await tryFill(page, '[placeholder*="know" i]', message);

      const safeName = row.company.replace(/[^a-z0-9]/gi, '-').toLowerCase();

      await page.screenshot({
        path: `filled-${safeName}.png`,
        fullPage: true
      });

      console.log(`✅ Filled ${row.company}`);
      console.log('Review the form. Complete CAPTCHA manually if needed.');
      console.log('When ready, press ENTER here to continue.');

      await new Promise(resolve => {
        process.stdin.once('data', resolve);
      });

    } catch (err) {
      console.log(`❌ Error on ${row.company}: ${err.message}`);
    }

    await page.close().catch(() => {});
  }

  await browser.close();
})();