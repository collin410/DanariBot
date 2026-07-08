const { chromium } = require('playwright');
const fs = require('fs');
const { parse } = require('csv-parse/sync');
const { stringify } = require('csv-stringify/sync');

// Read prospects.csv
const rows = parse(fs.readFileSync('prospects.csv'), {
  columns: true,
  skip_empty_lines: true
});

// Rank possible contact links
function scoreLink(link) {
  const text = (link.text || '').toLowerCase();
  const href = (link.href || '').toLowerCase();

  if (href.includes('/contact') || text === 'contact' || text === 'contact us') return 100;
  if (href.includes('contact-us')) return 95;
  if (text.includes('get in touch')) return 90;
  if (text.includes('contact')) return 80;
  if (href.includes('support')) return 70;
  if (text.includes('support')) return 70;
  if (text.includes('advertise')) return 60;
  if (text.includes('partner')) return 50;

  return 0;
}

// Find the best contact page
async function findContactPage(page, website) {
  await page.goto(website, {
    waitUntil: 'domcontentloaded',
    timeout: 30000
  });

  const links = await page.locator('a').evaluateAll(anchors =>
    anchors.map(a => ({
      text: (a.innerText || '').trim(),
      href: a.href
    }))
  );

  const ranked = links
    .map(link => ({
      ...link,
      score: scoreLink(link)
    }))
    .filter(link => link.score > 0)
    .sort((a, b) => b.score - a.score);

  return ranked.length ? ranked[0] : null;
}

// Detect forms on the contact page
async function detectForm(page, url) {
  await page.goto(url, {
  waitUntil: 'domcontentloaded',
  timeout: 60000
});

  const forms = await page.locator('form').count();
  const inputs = await page.locator('input, textarea, select').count();
  const buttons = await page.locator('button, input[type="submit"]').count();
  const iframes = page.frames().length - 1;

  const bodyText = await page
    .locator('body')
    .innerText()
    .catch(() => '');

  const embeddedFormHints =
    /hubspot|marketo|typeform|gravity forms|contact form 7|elementor|pardot|salesforce|calendly/i.test(
      bodyText.toLowerCase()
    );

  return {
    has_form:
      forms > 0 ||
      inputs >= 3 ||
      iframes > 0 ||
      embeddedFormHints,

    forms,
    inputs,
    buttons,
    iframes
  };
}

// Main program
(async () => {

  const browser = await chromium.launch({
    headless: false
  });

  const results = [];

  for (const row of rows) {

    const page = await browser.newPage();

    console.log(`Checking ${row.company}...`);

    try {

      const contact = await findContactPage(page, row.website);

      if (!contact) {

        console.log("❌ No contact page found");

        results.push({
          company: row.company,
          website: row.website,
          contact_page: "",
          status: "not found",
          has_form: "no",
          notes: ""
        });

      } else {

        console.log(`✅ Contact page: ${contact.href}`);

        const formInfo = await detectForm(page, contact.href);

        console.log(
          formInfo.has_form
            ? "✅ Form detected"
            : "⚠️ No form detected"
        );

        results.push({
          company: row.company,
          website: row.website,
          contact_page: contact.href,
          status: "found",
          has_form: formInfo.has_form ? "yes" : "no",
          notes: `Matched: ${contact.text}; forms:${formInfo.forms}; inputs:${formInfo.inputs}; buttons:${formInfo.buttons}; iframes:${formInfo.iframes}`
        });

      }

    } catch (err) {

      console.log(`❌ Error: ${err.message}`);

      results.push({
        company: row.company,
        website: row.website,
        contact_page: "",
        status: "error",
        has_form: "unknown",
        notes: err.message
      });

    }

    await page.close();

  }

  await browser.close();

  fs.writeFileSync(
    "contact-results.csv",
    stringify(results, { header: true })
  );

  console.log("✅ Saved results to contact-results.csv");

})();