const { chromium } = require('playwright');
const fs = require('fs');
const { parse } = require('csv-parse/sync');
const { stringify } = require('csv-stringify/sync');
const readline = require('readline');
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

const summary = {
  submitted: 0,
  captcha_failed: 0,
  submit_failed: 0,
  fill_failed: 0,
  site_broken: 0,
  skipped: 0,
  errors: 0
};

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => rl.question(question, answer => {
    rl.close();
    resolve(answer.trim());
  }));
}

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
  let logs = [];
  if (fs.existsSync(logPath)) {
    logs = parse(fs.readFileSync(logPath), { columns: true, skip_empty_lines: true });
  }
  logs.push(entry);
  fs.writeFileSync(logPath, stringify(logs, { header: true }));
}

function getHistoryRecord(companyName) {
  return history.find(item => item.company.toLowerCase() === companyName.toLowerCase());
}

function shouldSkipCompany(companyName) {
  const record = getHistoryRecord(companyName);
  if (!record) return false;

  const attempts = Number(record.attempts || 0);
  const status = (record.status || '').toLowerCase();
  const result = (record.result || '').toLowerCase();

  if (attempts >= 2 && (status.includes('failed') || result.includes('failed') || result.includes('error'))) {
    console.log(`⏭ Skipping ${companyName} — failed ${attempts} times`);
    summary.skipped++;
    return true;
  }

  if (record.next_eligible && new Date() < new Date(record.next_eligible)) {
    console.log(`⏭ Skipping ${companyName}`);
    console.log(`   Last contacted: ${record.last_contacted}`);
    console.log(`   Next eligible: ${record.next_eligible}`);
    summary.skipped++;
    return true;
  }

  return false;
}

function updateHistory(row, outcome, reason) {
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

  if (outcome !== 'skip') {
    record.attempts = String(Number(record.attempts || 0) + 1);
  }

  record.last_method = 'contact_form';
  record.result = outcome;
  record.status = outcome;
  record.notes = reason;

  if (outcome === 'submitted') {
    record.last_contacted = today;
    record.next_eligible = addDays(today, 90);
  }

  writeHistory();
}

function createMessage(companyName) {
  return `Hi ${companyName},

Collin w/ Danari here (since 2009).

We source direct PPC search traffic at low cost w/ granular targeting (ZIP, device, browser, hour). Easy panel—managed or self-serve. Might complement your campaigns.

If we ran a free 10K click test on one of your client campaigns at no cost and no commitment, would that be worth a quick look?

Thanks,
~Collin`;
}

function getValueForField(text, companyName) {
  const t = text.toLowerCase().replace(/\*/g, '').trim();

  if (t.includes('first name')) return ['First Name', config.firstName];
  if (t.includes('last name')) return ['Last Name', config.lastName];

  if (
    t.includes('full name') ||
    t.includes('your name') ||
    t === 'name'
  ) {
    return ['Full Name', `${config.firstName} ${config.lastName}`];
  }

  if (t.includes('email')) return ['Email', config.email];

  if (
    t.includes('phone') ||
    t.includes('phone number') ||
    t.includes('mobile') ||
    t.includes('cell')
  ) {
    return ['Phone', config.phone];
  }

  if (
    t.includes('company website') ||
    t.includes('company url') ||
    t.includes('business url') ||
    t.includes('website') ||
    t.includes('url')
  ) {
    return ['Website', config.website];
  }

  if (
    t.includes('company name') ||
    t.includes('company') ||
    t.includes('organization')
  ) {
    return ['Company', config.company];
  }

  if (t.includes('job title') || t.includes('title')) {
    return ['Job Title', config.jobTitle];
  }

  if (
    t.includes('message') ||
    t.includes('comments') ||
    t.includes('information') ||
    t.includes('help') ||
    t.includes('know')
  ) {
    return ['Message', createMessage(companyName)];
  }

  return null;
}

async function smartFillFrame(frame, companyName) {
  const report = [];
  const fields = await frame.locator('input, textarea').elementHandles();

  for (const field of fields) {
    const info = await field.evaluate(el => {
      const id = el.id || '';
      const name = el.getAttribute('name') || '';
      const placeholder = el.getAttribute('placeholder') || '';
      const type = el.getAttribute('type') || '';
      const aria = el.getAttribute('aria-label') || '';
      const value = el.value || '';

      let label = '';

      if (id) {
        const labelEl = document.querySelector(`label[for="${id}"]`);
        if (labelEl) label = labelEl.innerText || '';
      }

      if (!label) {
        label = el.closest('label')?.innerText || '';
      }

      let nearby = '';
      const parent = el.parentElement;
      const grand = parent?.parentElement;

      if (parent && parent.innerText && parent.innerText.length < 150) {
        nearby += ' ' + parent.innerText;
      }

      if (grand && grand.innerText && grand.innerText.length < 200) {
        nearby += ' ' + grand.innerText;
      }

      if (el.previousElementSibling?.innerText) {
        nearby += ' ' + el.previousElementSibling.innerText;
      }

      return {
        type,
        value,
        text: `${label} ${name} ${placeholder} ${aria} ${nearby} ${type}`
      };
    });

    if (['hidden', 'submit', 'button', 'checkbox', 'radio'].includes(info.type)) continue;
    if (info.value && info.value.trim()) continue;

    const match = getValueForField(info.text, companyName);
    if (!match) continue;

    const [fieldType, value] = match;

    try {
      await field.fill(value);
      report.push(`✓ ${fieldType}`);
    } catch {
      report.push(`✗ ${fieldType}`);
    }
  }

  const selects = await frame.locator('select').elementHandles();

  for (const select of selects) {
    try {
      await select.selectOption({ index: 1 });
      report.push('✓ Dropdown');
    } catch {
      report.push('✗ Dropdown');
    }
  }

  return report;
}

async function smartFill(page, companyName) {
  let report = [];

  for (const frame of page.frames()) {
    const frameReport = await smartFillFrame(frame, companyName).catch(() => []);
    report = report.concat(frameReport);
  }

  return report;
}

(async () => {
  const browser = await chromium.launch({ headless: false });

  for (const row of rows) {
    if (shouldSkipCompany(row.company)) continue;

    if (!row.contact_page || row.status !== 'found') {
      console.log(`Skipping ${row.company}`);
      summary.skipped++;
      continue;
    }

    const page = await browser.newPage();
    const safeName = row.company.replace(/[^a-z0-9]/gi, '-').toLowerCase();
    const filledScreenshot = `v2-filled-${safeName}.png`;
    const submittedScreenshot = `v2-submitted-${safeName}.png`;

    console.log(`\nOpening ${row.company}: ${row.contact_page}`);

    try {
      await page.goto(row.contact_page, {
        waitUntil: 'domcontentloaded',
        timeout: 60000
      });

      await page.waitForTimeout(3000);

      const report = await smartFill(page, row.company);

      await page.screenshot({
        path: filledScreenshot,
        fullPage: true
      });

      console.log(`\nReport for ${row.company}:`);
      console.log(report.length ? report.join('\n') : 'No matching fields found.');

      console.log('\nReview the form. Complete CAPTCHA manually if possible. Then click Submit if ready.');
      console.log('Choose outcome:');
      console.log('1 = Submitted successfully');
      console.log('2 = CAPTCHA failed');
      console.log('3 = Form would not submit');
      console.log('4 = Form filled incorrectly');
      console.log('5 = Website broken');
      console.log('6 = Skip for now');

      const choice = await ask('Enter choice: ');

      let outcome = 'skip';
      let reason = 'skipped';

      if (choice === '1') {
        outcome = 'submitted';
        reason = 'manual confirmation';
        summary.submitted++;

        await page.screenshot({
          path: submittedScreenshot,
          fullPage: true
        }).catch(() => {});
      } else if (choice === '2') {
        outcome = 'captcha_failed';
        reason = 'captcha failed';
        summary.captcha_failed++;
      } else if (choice === '3') {
        outcome = 'submit_failed';
        reason = 'form would not submit';
        summary.submit_failed++;
      } else if (choice === '4') {
        outcome = 'fill_failed';
        reason = 'form filled incorrectly';
        summary.fill_failed++;
      } else if (choice === '5') {
        outcome = 'site_broken';
        reason = 'website broken';
        summary.site_broken++;
      } else {
        outcome = 'skip';
        reason = 'skipped for now';
        summary.skipped++;
      }

      appendLog({
        date: todayString(),
        company: row.company,
        website: row.website,
        contact_page: row.contact_page,
        outcome,
        reason,
        filled_screenshot: filledScreenshot,
        submitted_screenshot: choice === '1' ? submittedScreenshot : '',
        fields_report: report.join(' | ')
      });

      updateHistory(row, outcome, reason);

    } catch (err) {
      console.log(`❌ Error on ${row.company}: ${err.message}`);
      summary.errors++;

      appendLog({
        date: todayString(),
        company: row.company,
        website: row.website,
        contact_page: row.contact_page,
        outcome: 'error',
        reason: err.message,
        filled_screenshot: '',
        submitted_screenshot: '',
        fields_report: ''
      });

      updateHistory(row, 'error', err.message);
    }

    await page.close().catch(() => {});
  }

  await browser.close();

  console.log('\n========== DANARIBOT V2 SUMMARY ==========');
  console.log(`Submitted:        ${summary.submitted}`);
  console.log(`CAPTCHA failed:   ${summary.captcha_failed}`);
  console.log(`Submit failed:    ${summary.submit_failed}`);
  console.log(`Fill failed:      ${summary.fill_failed}`);
  console.log(`Website broken:   ${summary.site_broken}`);
  console.log(`Skipped:          ${summary.skipped}`);
  console.log(`Errors:           ${summary.errors}`);
  console.log('==========================================');
})();