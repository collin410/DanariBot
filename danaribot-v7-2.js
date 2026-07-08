const { chromium } = require('playwright');
const fs = require('fs');
const { parse } = require('csv-parse/sync');
const { stringify } = require('csv-stringify/sync');
const readline = require('readline');
const config = require('./config');

const prospectsPath = 'prospects.csv';
const historyPath = 'prospect-history.csv';
const logPath = 'submission-log.csv';

const prospects = parse(fs.readFileSync(prospectsPath), {
  columns: true,
  skip_empty_lines: true
});

let history = fs.existsSync(historyPath)
  ? parse(fs.readFileSync(historyPath), { columns: true, skip_empty_lines: true, relax_column_count: true })
  : [];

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

function getDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

function appendLog(entry) {
  let logs = [];

  if (fs.existsSync(logPath)) {
    logs = parse(fs.readFileSync(logPath), {
      columns: true,
      skip_empty_lines: true,
      relax_column_count: true
    });
  }

  logs.push(entry);
  fs.writeFileSync(logPath, stringify(logs, { header: true }));
}

function writeHistory() {
  const headers = [
    'company',
    'website',
    'status',
    'last_contacted',
    'next_eligible',
    'attempts',
    'last_method',
    'result',
    'contact_name',
    'email',
    'linkedin',
    'notes'
  ];

  fs.writeFileSync(historyPath, stringify(history, { header: true, columns: headers }));
}

function getHistoryRecord(row) {
  const rowDomain = getDomain(row.website);

  return history.find(item => {
    const itemDomain = getDomain(item.website);

    const sameName =
      (item.company || '').toLowerCase() === (row.company || '').toLowerCase();

    const sameDomain =
      rowDomain && itemDomain && rowDomain === itemDomain;

    return sameName || sameDomain;
  });
}

function shouldSkip(row) {
  const record = getHistoryRecord(row);
  if (!record) return false;

  const attempts = Number(record.attempts || 0);
  const status = (record.status || '').toLowerCase();

  if (status === 'submitted' && record.next_eligible && new Date() < new Date(record.next_eligible)) {
    console.log(`⏭ Skipping ${row.company} — already submitted until ${record.next_eligible}`);
    return true;
  }

  if (attempts >= 2 && status !== 'submitted') {
    console.log(`⏭ Skipping ${row.company} — failed/attempted ${attempts} times`);
    return true;
  }

  return false;
}

function updateHistory(row, outcome, reason) {
  const today = todayString();
  let record = getHistoryRecord(row);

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

  record.company = row.company;
  record.website = row.website;
  record.status = outcome;
  record.result = outcome;
  record.last_method = 'contact_form';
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

function isSameDomain(baseUrl, testUrl) {
  const base = getDomain(baseUrl);
  const test = getDomain(testUrl);

  return base && test && (test === base || test.endsWith('.' + base));
}

function isHomepage(companyWebsite, href) {
  try {
    const companyUrl = new URL(companyWebsite);
    const linkUrl = new URL(href);

    const sameHost =
      companyUrl.hostname.replace(/^www\./, '') ===
      linkUrl.hostname.replace(/^www\./, '');

    const homePath =
      linkUrl.pathname === '/' ||
      linkUrl.pathname === '' ||
      linkUrl.pathname === '/home';

    return sameHost && homePath;
  } catch {
    return false;
  }
}

function scoreContactLink(link, companyWebsite) {
  const text = (link.text || '').toLowerCase().trim();
  const href = (link.href || '').toLowerCase().trim();

  if (!href || href.startsWith('mailto:')) return 0;
  if (!isSameDomain(companyWebsite, href)) return 0;

  const homepage = isHomepage(companyWebsite, href);

  if (homepage && text !== 'contact' && text !== 'contact us') {
    return 0;
  }

  const badPaths = [
    '/news',
    '/blog',
    '/article',
    '/press',
    '/case-study',
    '/case-studies',
    '/portfolio',
    '/work',
    '/careers',
    '/jobs',
    '/events',
    '/webinar',
    '/podcast',
    '/resources',
    '/insights'
  ];

  if (badPaths.some(path => href.includes(path))) {
    return 0;
  }

  if (href.includes('/contact-us')) return 120;
  if (href.includes('/contact')) return 115;
  if (href.includes('/get-in-touch')) return 110;
  if (href.includes('/talk-to-us')) return 105;
  if (href.includes('/request')) return 95;
  if (href.includes('/connect')) return 90;

  if (text === 'contact') return homepage ? 90 : 120;
  if (text === 'contact us') return homepage ? 90 : 120;
  if (text.includes('get in touch')) return 110;
  if (text.includes('talk to us')) return 105;
  if (text.includes('request a consultation')) return 100;
  if (text.includes('book a call')) return 90;
  if (text.includes('schedule')) return 80;

  return 0;
}

async function pageHasForm(page) {
  try {
    await page.waitForTimeout(2000);

    const inputs = await page.locator('input, textarea, select').count();
    const forms = await page.locator('form').count();
    const iframes = page.frames().length - 1;

    return forms > 0 || inputs >= 3 || iframes > 0;
  } catch {
    return false;
  }
}

async function findContactPage(page, companyWebsite) {
  await page.goto(companyWebsite, {
    waitUntil: 'domcontentloaded',
    timeout: 60000
  });

  await page.waitForTimeout(4000);

  const links = await page.locator('a').evaluateAll(anchors =>
    anchors.map(a => ({
      text: (a.innerText || '').trim(),
      href: a.href
    }))
  );

  const ranked = links
    .map(link => ({
      ...link,
      score: scoreContactLink(link, companyWebsite)
    }))
    .filter(link => link.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  console.log('Contact page candidates:');
  ranked.forEach(link => {
    console.log(`  ${link.score} - ${link.href}`);
  });

  for (const candidate of ranked) {
    try {
      await page.goto(candidate.href, {
        waitUntil: 'domcontentloaded',
        timeout: 60000
      });

      const hasForm = await pageHasForm(page);

      if (hasForm) {
        console.log(`✅ Using contact page: ${candidate.href}`);
        return candidate.href;
      }

      console.log(`⚠️ No form found on: ${candidate.href}`);
    } catch (err) {
      console.log(`⚠️ Could not test candidate: ${candidate.href}`);
      console.log(`   ${err.message}`);
    }
  }

  return null;
}

function normalize(text) {
  return (text || '')
    .toLowerCase()
    .replace(/\*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function classifyField(info, companyName) {
  const label = normalize(info.label);
  const placeholder = normalize(info.placeholder);
  const name = normalize(info.name);
  const aria = normalize(info.aria);
  const type = normalize(info.type);
  const nearby = normalize(info.nearby);

  const all = `${label} ${placeholder} ${name} ${aria} ${nearby}`;

  if (type === 'email' || all.includes('email')) {
    return ['Email', config.email, 100];
  }

  if (type === 'tel' || all.includes('phone') || all.includes('mobile') || all.includes('cell')) {
    return ['Phone', config.phone, 100];
  }

  if (all.includes('first name') || name.includes('first')) {
    return ['First Name', config.firstName, 98];
  }

  if (all.includes('last name') || name.includes('last')) {
    return ['Last Name', config.lastName, 98];
  }

  if (
    label === 'name' ||
    placeholder === 'name' ||
    all.includes('full name') ||
    all.includes('your name') ||
    all.includes('contact name')
  ) {
    return ['Full Name', `${config.firstName} ${config.lastName}`, 96];
  }

  if (
    all.includes('website') ||
    all.includes('domain') ||
    all.includes('your domain') ||
    all.includes('business url') ||
    all.includes('company url') ||
    all.includes('web address') ||
    name.includes('url')
  ) {
    return ['Website', config.website, 96];
  }

  if (
    all.includes('company name') ||
    all.includes('company') ||
    all.includes('organization') ||
    all.includes('business name') ||
    all.includes('agency name') ||
    all.includes('employer')
  ) {
    return ['Company', config.company, 95];
  }

  if (
    all.includes('job title') ||
    all.includes('position') ||
    all.includes('your title') ||
    label === 'title'
  ) {
    return ['Job Title', config.jobTitle, 92];
  }

  if (
    all.includes('message') ||
    all.includes('comments') ||
    all.includes('comment') ||
    all.includes('question') ||
    all.includes('questions') ||
    all.includes('tell us more') ||
    all.includes('tell us about') ||
    all.includes('please tell us more') ||
    all.includes('describe') ||
    all.includes('project') ||
    all.includes('project details') ||
    all.includes('project description') ||
    all.includes('biggest challenge') ||
    all.includes('growth challenge') ||
    all.includes('business goals') ||
    all.includes('additional information') ||
    all.includes('additional details') ||
    all.includes('how can we help') ||
    all.includes('what can we help') ||
    all.includes('what are you looking for') ||
    all.includes('explain your needs') ||
    all.includes('notes') ||
    all.includes('brief') ||
    all.includes('overview')
  ) {
    return ['Message', createMessage(companyName), 95];
  }

  return null;
}

async function humanFill(handle, value) {
  await handle.click({ timeout: 5000 }).catch(() => {});
  await handle.fill('').catch(() => {});
  await handle.type(value, { delay: 15 });
}

async function fillFrame(frame, companyName) {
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

      if (!label && el.previousElementSibling?.innerText) {
        label = el.previousElementSibling.innerText;
      }

      let nearby = '';
      const parent = el.parentElement;
      const grand = parent?.parentElement;

      if (parent?.innerText && parent.innerText.length < 250) {
        nearby += ' ' + parent.innerText;
      }

      if (grand?.innerText && grand.innerText.length < 350) {
        nearby += ' ' + grand.innerText;
      }

      return {
        id,
        name,
        placeholder,
        type,
        aria,
        label,
        nearby,
        value
      };
    });

    if (['hidden', 'submit', 'button', 'checkbox', 'radio'].includes(info.type)) {
      continue;
    }

    if (info.value && info.value.trim()) {
      continue;
    }

    const match = classifyField(info, companyName);
    if (!match) {
      continue;
    }

    const [fieldType, value, confidence] = match;

    if (confidence < 90) {
      report.push(`? ${fieldType}: low confidence`);
      continue;
    }

    try {
      await humanFill(field, value);
      report.push(`✓ ${fieldType}`);
    } catch {
      report.push(`✗ ${fieldType}`);
    }
  }

  const selects = await frame.locator('select').elementHandles();

  for (const select of selects) {
    try {
      const selected = await select.evaluate(el => el.value || '');

      if (selected && selected.trim()) {
        continue;
      }

      await select.selectOption({ index: 1 });
      report.push('✓ Dropdown');
    } catch {
      report.push('✗ Dropdown');
    }
  }

  const checkboxes = await frame.locator('input[type="checkbox"]').elementHandles();

  for (const box of checkboxes) {
    const info = await box.evaluate(el => {
      const label = el.closest('label')?.innerText || '';
      const nearby = el.parentElement?.innerText || '';
      return `${label} ${nearby}`.toLowerCase();
    });

    if (
      info.includes('ppc') ||
      info.includes('paid search') ||
      info.includes('google ads') ||
      info.includes('search marketing')
    ) {
      try {
        await box.check();
        report.push('✓ PPC Checkbox');
      } catch {
        report.push('✗ PPC Checkbox');
      }
    }
  }

  return report;
}

async function smartFill(page, companyName) {
  let report = [];

  for (const frame of page.frames()) {
    const frameReport = await fillFrame(frame, companyName).catch(() => []);
    report = report.concat(frameReport);
  }

  return report;
}

(async () => {
  const browser = await chromium.launch({ headless: false });

  const summary = {
    submitted: 0,
    captcha_failed: 0,
    submit_failed: 0,
    fill_failed: 0,
    site_broken: 0,
    skipped: 0,
    errors: 0
  };

  for (const row of prospects) {
    if (!row.company || !row.website || row.company === 'company') {
      continue;
    }

    if (shouldSkip(row)) {
      summary.skipped++;
      continue;
    }

    const page = await browser.newPage();
    const safeName = row.company.replace(/[^a-z0-9]/gi, '-').toLowerCase();

    console.log(`\nOpening ${row.company}: ${row.website}`);

    try {
      const contactPage = await findContactPage(page, row.website);

      if (!contactPage) {
        console.log('❌ No valid same-domain contact page found');

        updateHistory(row, 'no_contact_page', 'No valid same-domain contact page found');
        summary.site_broken++;

        await page.close().catch(() => {});
        continue;
      }

      console.log(`✅ Contact page: ${contactPage}`);

      await page.goto(contactPage, {
        waitUntil: 'domcontentloaded',
        timeout: 60000
      });

      await page.waitForTimeout(6000);

      const report = await smartFill(page, row.company);

      const filledScreenshot = `v7-2-filled-${safeName}.png`;
      const submittedScreenshot = `v7-2-submitted-${safeName}.png`;

      await page.screenshot({
        path: filledScreenshot,
        fullPage: true
      });

      console.log(`\nReport for ${row.company}:`);
      console.log(report.length ? report.join('\n') : 'No matching fields found.');

      console.log('\nReview the form. Complete CAPTCHA manually if possible. Then click Submit if ready.');
      console.log('1 = Submitted successfully');
      console.log('2 = CAPTCHA failed');
      console.log('3 = Form would not submit');
      console.log('4 = Form filled incorrectly');
      console.log('5 = Website broken / wrong contact page');
      console.log('6 = Skip for now');

      const choice = await ask('Enter choice: ');

      let outcome = 'skip';
      let reason = 'skipped for now';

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
        reason = 'website broken or wrong contact page';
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
        contact_page: contactPage,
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
        contact_page: '',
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

  console.log('\n========== DANARIBOT V7.2 SUMMARY ==========');
  console.log(`Submitted:        ${summary.submitted}`);
  console.log(`CAPTCHA failed:   ${summary.captcha_failed}`);
  console.log(`Submit failed:    ${summary.submit_failed}`);
  console.log(`Fill failed:      ${summary.fill_failed}`);
  console.log(`Website broken:   ${summary.site_broken}`);
  console.log(`Skipped:          ${summary.skipped}`);
  console.log(`Errors:           ${summary.errors}`);
  console.log('============================================');
})();