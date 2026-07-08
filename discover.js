const { chromium } = require('playwright');
const fs = require('fs');
const { parse } = require('csv-parse/sync');
const { stringify } = require('csv-stringify/sync');

const prospectsPath = 'prospects.csv';
const historyPath = 'prospect-history.csv';
const resultsPath = 'contact-results.csv';

let prospects = parse(fs.readFileSync(prospectsPath), {
  columns: true,
  skip_empty_lines: true
});

let history = fs.existsSync(historyPath)
  ? parse(fs.readFileSync(historyPath), {
      columns: true,
      skip_empty_lines: true
    })
  : [];

let existingResults = fs.existsSync(resultsPath)
  ? parse(fs.readFileSync(resultsPath), {
      columns: true,
      skip_empty_lines: true
    })
  : [];

function today() {
  return new Date();
}

function getHistory(companyName) {
  return history.find(
    h => h.company.toLowerCase() === companyName.toLowerCase()
  );
}

function shouldSkipByHistory(companyName) {
  const record = getHistory(companyName);
  if (!record) return false;

  const attempts = Number(record.attempts || 0);
  const status = (record.status || '').toLowerCase();
  const result = (record.result || '').toLowerCase();

  if (status === 'no_contact_page') {
    console.log(`⏭ Skipping ${companyName} — no contact page previously found`);
    return true;
  }

  if (attempts >= 2 && (status.includes('failed') || result.includes('failed') || result.includes('error'))) {
    console.log(`⏭ Skipping ${companyName} — failed ${attempts} times`);
    return true;
  }

  if (record.next_eligible && today() < new Date(record.next_eligible)) {
    console.log(`⏭ Skipping ${companyName} — in 90-day cooldown until ${record.next_eligible}`);
    return true;
  }

  return false;
}

function resultExists(companyName) {
  return existingResults.some(
    r => r.company.toLowerCase() === companyName.toLowerCase()
  );
}

function scoreLink(link) {
  const text = (link.text || '').toLowerCase();
  const href = (link.href || '').toLowerCase();

  if (href.startsWith('mailto:')) return 5;
  if (href.includes('/contact') || text === 'contact' || text === 'contact us') return 100;
  if (href.includes('contact-us')) return 95;
  if (text.includes('get in touch')) return 90;
  if (text.includes('contact')) return 80;
  if (text.includes('advertise')) return 60;
  if (text.includes('partner')) return 50;

  return 0;
}

async function findContactPage(page, website) {
  await page.goto(website, {
    waitUntil: 'domcontentloaded',
    timeout: 60000
  });

  const links = await page.locator('a').evaluateAll(anchors =>
    anchors.map(a => ({
      text: (a.innerText || '').trim(),
      href: a.href
    }))
  );

  const ranked = links
    .map(link => ({ ...link, score: scoreLink(link) }))
    .filter(link => link.score > 0)
    .sort((a, b) => b.score - a.score);

  return ranked.length ? ranked[0] : null;
}

async function detectForm(page, url) {
  if (!url || url.startsWith('mailto:')) {
    return { has_form: false, forms: 0, inputs: 0, buttons: 0, iframes: 0 };
  }

  await page.goto(url, {
    waitUntil: 'domcontentloaded',
    timeout: 60000
  });

  await page.waitForTimeout(2000);

  const forms = await page.locator('form').count();
  const inputs = await page.locator('input, textarea, select').count();
  const buttons = await page.locator('button, input[type="submit"]').count();
  const iframes = page.frames().length - 1;

  return {
    has_form: forms > 0 || inputs >= 3 || iframes > 0,
    forms,
    inputs,
    buttons,
    iframes
  };
}

function markProcessed(companyName) {
  prospects = prospects.map(row => {
    if (row.company.toLowerCase() === companyName.toLowerCase()) {
      return { ...row, processed: 'yes' };
    }
    return row;
  });
}

function writeProspects() {
  fs.writeFileSync(prospectsPath, stringify(prospects, { header: true }));
}

function writeResults() {
  fs.writeFileSync(resultsPath, stringify(existingResults, { header: true }));
}

(async () => {
  const browser = await chromium.launch({ headless: false });

  for (const row of prospects) {
    if ((row.processed || '').toLowerCase() === 'yes') {
      continue;
    }

    if (shouldSkipByHistory(row.company)) {
      markProcessed(row.company);
      continue;
    }

    if (resultExists(row.company)) {
      console.log(`⏭ Skipping ${row.company} — already in contact-results.csv`);
      markProcessed(row.company);
      continue;
    }

    const page = await browser.newPage();

    console.log(`Checking ${row.company}...`);

    try {
      const contact = await findContactPage(page, row.website);

      if (!contact) {
        console.log('❌ No contact page found');

        existingResults.push({
          company: row.company,
          website: row.website,
          contact_page: '',
          status: 'not found',
          has_form: 'no',
          notes: ''
        });

        markProcessed(row.company);
        await page.close();
        continue;
      }

      if (contact.href.startsWith('mailto:')) {
        console.log(`📧 Email-only contact: ${contact.href}`);

        existingResults.push({
          company: row.company,
          website: row.website,
          contact_page: contact.href,
          status: 'email_only',
          has_form: 'no',
          notes: `Matched email link: ${contact.text}`
        });

        markProcessed(row.company);
        await page.close();
        continue;
      }

      console.log(`✅ Contact page: ${contact.href}`);

      const formInfo = await detectForm(page, contact.href);

      console.log(formInfo.has_form ? '✅ Form detected' : '⚠️ No form detected');

      existingResults.push({
        company: row.company,
        website: row.website,
        contact_page: contact.href,
        status: 'found',
        has_form: formInfo.has_form ? 'yes' : 'no',
        notes: `Matched: ${contact.text}; forms:${formInfo.forms}; inputs:${formInfo.inputs}; buttons:${formInfo.buttons}; iframes:${formInfo.iframes}`
      });

      markProcessed(row.company);

    } catch (err) {
      console.log(`❌ Error: ${err.message}`);

      existingResults.push({
        company: row.company,
        website: row.website,
        contact_page: '',
        status: 'error',
        has_form: 'unknown',
        notes: err.message
      });

      markProcessed(row.company);
    }

    await page.close().catch(() => {});
  }

  await browser.close();

  writeResults();
  writeProspects();

  console.log('✅ Discovery complete.');
  console.log('✅ Updated contact-results.csv');
  console.log('✅ Updated prospects.csv processed column');
})();