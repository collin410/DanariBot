const { chromium } = require('playwright');
const fs = require('fs');
const { parse } = require('csv-parse/sync');
const { stringify } = require('csv-stringify/sync');
const config = require('./config');

const rows = parse(fs.readFileSync('contact-results.csv'), {
  columns: true,
  skip_empty_lines: true
});

const historyPath = 'prospect-history.csv';
const logPath = 'submission-log.csv';

let history = parse(fs.readFileSync(historyPath), {
  columns: true,
  skip_empty_lines: true
});

function todayString() {
  return new Date().toISOString().slice(0, 10);
}

function addDays(date, days) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function writeHistory() {
  fs.writeFileSync(historyPath, stringify(history, { header: true }));
}

function appendLog(entry) {
  const exists = fs.existsSync(logPath);

  const rows = exists
    ? parse(fs.readFileSync(logPath), { columns: true, skip_empty_lines: true })
    : [];

  rows.push(entry);

  fs.writeFileSync(logPath, stringify(rows, { header: true }));
}

function createMessage(companyName) {
  return `Hi ${companyName},

Collin w/ Danari here (since 2009).

We source direct PPC search traffic at low cost w/ granular targeting (ZIP, device, browser, hour). Easy panel—managed or self-serve. Might complement your campaigns.

If we ran a free 10K click test on one of your client campaigns at no cost and no commitment, would that be worth a quick look?

Thanks,
~Collin`;
}

function getHistoryRecord(companyName) {
  return history.find(
    item => item.company.toLowerCase() === companyName.toLowerCase()
  );
}

function shouldSkipCompany(companyName) {
  const record = getHistoryRecord(companyName);
  if (!record) return false;

  const attempts = Number(record.attempts || 0);
  const status = (record.status || '').toLowerCase();
  const result = (record.result || '').toLowerCase();

  if (
    attempts >= 2 &&
    (status.includes('failed') || result.includes('failed') || result.includes('error'))
  ) {
    console.log(`⏭ Skipping ${companyName}`);
    console.log(`   Reason: failed ${attempts} times`);
    return true;
  }

  if (record.next_eligible && new Date() < new Date(record.next_eligible)) {
    console.log(`⏭ Skipping ${companyName}`);
    console.log(`   Last contacted: ${record.last_contacted}`);
    console.log(`   Next eligible: ${record.next_eligible}`);
    return true;
  }

  return false;
}

function updateHistory(row, submitted, reason) {
  const today = todayString();
  let record = getHistoryRecord(row.company);

  if (!record) {
    record = {
      company: row.company,
      website: row.website,
      status: '',
      last_contacted: '',
      next_eligible: '',
      attempts: '0',
      last_method: '',
      result: '',
      contact_name: '',
      email: '',
      linkedin: '',
      notes: ''
    };
    history.push(record);
  }

  record.attempts = String(Number(record.attempts || 0) + 1);
  record.last_method = 'contact_form';
  record.result = submitted ? 'submitted' : 'failed';
  record.status = submitted ? 'submitted' : 'failed';
  record.notes = reason;

  if (submitted) {
    record.last_contacted = today;
    record.next_eligible = addDays(today, 90);
  }

  writeHistory();
}

function getValueForField(text, companyName) {
  const t = text.toLowerCase();

  if (t.includes('first') && t.includes('name')) return ['First Name', config.firstName];
  if (t.includes('last') && t.includes('name')) return ['Last Name', config.lastName];
  if (t.includes('full name') || t.includes('your name') || t === 'name') return ['Full Name', `${config.firstName} ${config.lastName}`];

  if (t.includes('email')) return ['Email', config.email];
  if (t.includes('phone') || t.includes('mobile') || t.includes('cell')) return ['Phone', config.phone];
  if (t.includes('company') || t.includes('organization')) return ['Company', config.company];
  if (t.includes('job') || t.includes('title')) return ['Job Title', config.jobTitle];
  if (t.includes('website') || t.includes('business url') || t.includes('url')) return ['Website', config.website];

  if (t.includes('message') || t.includes('comments') || t.includes('information') || t.includes('help') || t.includes('know')) {
    return ['Message', createMessage(companyName)];
  }

  return null;
}

async function smartFill(page, companyName) {
  const report = [];
  const fields = await page.locator('input, textarea').elementHandles();

  for (const field of fields) {
    const info = await field.evaluate(el => {
      const id = el.id || '';
      const name = el.getAttribute('name') || '';
      const placeholder = el.getAttribute('placeholder') || '';
      const type = el.getAttribute('type') || '';
      const aria = el.getAttribute('aria-label') || '';

      let label = '';

      if (id) {
        const labelEl = document.querySelector(`label[for="${id}"]`);
        if (labelEl) label = labelEl.innerText || '';
      }

      if (!label) {
        label = el.closest('label')?.innerText || '';
      }

      return {
        id,
        name,
        placeholder,
        type,
        aria,
        label,
        text: `${label} ${name} ${placeholder} ${aria} ${type}`
      };
    });

    if (['hidden', 'submit', 'button', 'checkbox', 'radio'].includes(info.type)) continue;

    const match = getValueForField(info.text, companyName);
    if (!match) continue;

    const [fieldType, value] = match;

    try {
      const currentValue = await field.evaluate(el => el.value || '');
      if (currentValue && currentValue.trim()) {
        report.push(`• ${fieldType}: already filled`);
        continue;
      }

      await field.fill(value);
      report.push(`✓ ${fieldType}: filled`);
    } catch {
      report.push(`✗ ${fieldType}: failed`);
    }
  }

  const selects = await page.locator('select').elementHandles();

  for (const select of selects) {
    try {
      await select.selectOption({ index: 1 });
      report.push('✓ Dropdown: selected first option');
    } catch {
      report.push('✗ Dropdown: failed');
    }
  }

  return report;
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
    const safeName = row.company.replace(/[^a-z0-9]/gi, '-').toLowerCase();

    console.log(`\nOpening ${row.company}: ${row.contact_page}`);

    try {
      await page.goto(row.contact_page, {
        waitUntil: 'domcontentloaded',
        timeout: 60000
      });

      const report = await smartFill(page, row.company);

      const filledScreenshot = `smart-filled-${safeName}.png`;

      await page.screenshot({
        path: filledScreenshot,
        fullPage: true
      });

      console.log(`\nReport for ${row.company}:`);
      console.log(report.length ? report.join('\n') : 'No matching fields found.');

      console.log('\nReview the form. Complete CAPTCHA manually if needed.');
      console.log('Click Submit manually. After you see a thank-you page, press ENTER here.');

      await new Promise(resolve => {
        process.stdin.once('data', resolve);
      });

      await page.waitForTimeout(5000);

      const bodyText = await page.locator('body').innerText().catch(() => '');

      const submitted =
        /thank you|thanks|submitted|we received|success|your message has been sent/i.test(bodyText);

      let submittedScreenshot = '';

      if (submitted) {
        submittedScreenshot = `submitted-${safeName}.png`;

        await page.screenshot({
          path: submittedScreenshot,
          fullPage: true
        });

        console.log(`✅ Submission confirmed for ${row.company}`);
      } else {
        console.log(`⚠️ No thank-you confirmation detected for ${row.company}`);
      }

      appendLog({
        date: todayString(),
        company: row.company,
        website: row.website,
        contact_page: row.contact_page,
        status: submitted ? 'submitted' : 'failed',
        reason: submitted ? 'thank-you detected' : 'no thank-you detected',
        filled_screenshot: filledScreenshot,
        submitted_screenshot: submittedScreenshot,
        fields_report: report.join(' | ')
      });

      updateHistory(
        row,
        submitted,
        submitted ? 'Thank-you confirmation detected' : 'No thank-you confirmation detected'
      );

    } catch (err) {
      console.log(`❌ Error on ${row.company}: ${err.message}`);

      appendLog({
        date: todayString(),
        company: row.company,
        website: row.website,
        contact_page: row.contact_page,
        status: 'error',
        reason: err.message,
        filled_screenshot: '',
        submitted_screenshot: '',
        fields_report: ''
      });

      updateHistory(row, false, err.message);
    }

    await page.close().catch(() => {});
  }

  await browser.close();
})();