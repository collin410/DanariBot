const fs = require('fs');
const { parse } = require('csv-parse/sync');
const { stringify } = require('csv-stringify/sync');

const logPath = 'submission-log.csv';
const outputPath = 'field-learning.csv';

if (!fs.existsSync(logPath)) {
  console.log('❌ submission-log.csv not found.');
  process.exit(1);
}

const logs = parse(fs.readFileSync(logPath), {
  columns: true,
  skip_empty_lines: true
});

const rows = logs.map(row => {
  const report = row.fields_report || '';

  return {
    date: row.date || '',
    company: row.company || '',
    outcome: row.outcome || row.status || '',
    reason: row.reason || '',
    contact_page: row.contact_page || '',
    filled_screenshot: row.filled_screenshot || '',
    submitted_screenshot: row.submitted_screenshot || '',
    first_name: report.includes('✓ First Name') ? 'yes' : report.includes('✗ First Name') ? 'failed' : 'missing',
    last_name: report.includes('✓ Last Name') ? 'yes' : report.includes('✗ Last Name') ? 'failed' : 'missing',
    full_name: report.includes('✓ Full Name') ? 'yes' : report.includes('✗ Full Name') ? 'failed' : 'missing',
    email: report.includes('✓ Email') ? 'yes' : report.includes('✗ Email') ? 'failed' : 'missing',
    phone: report.includes('✓ Phone') ? 'yes' : report.includes('✗ Phone') ? 'failed' : 'missing',
    company_field: report.includes('✓ Company') ? 'yes' : report.includes('✗ Company') ? 'failed' : 'missing',
    job_title: report.includes('✓ Job Title') ? 'yes' : report.includes('✗ Job Title') ? 'failed' : 'missing',
    website: report.includes('✓ Website') ? 'yes' : report.includes('✗ Website') ? 'failed' : 'missing',
    message: report.includes('✓ Message') ? 'yes' : report.includes('✗ Message') ? 'failed' : 'missing',
    dropdown: report.includes('✓ Dropdown') ? 'yes' : report.includes('✗ Dropdown') ? 'failed' : 'missing',
    ppc_checkbox: report.includes('✓ PPC Checkbox') ? 'yes' : report.includes('✗ PPC Checkbox') ? 'failed' : 'missing'
  };
});

fs.writeFileSync(outputPath, stringify(rows, { header: true }));

console.log(`✅ Learning report created: ${outputPath}`);
console.log(`Rows analyzed: ${rows.length}`);