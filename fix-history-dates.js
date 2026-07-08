const fs = require('fs');
const { parse } = require('csv-parse/sync');
const { stringify } = require('csv-stringify/sync');

const historyPath = 'prospect-history.csv';

function todayString() {
  return new Date().toISOString().slice(0, 10);
}

function addDays(date, days) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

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

const rawRows = parse(fs.readFileSync(historyPath), {
  relax_column_count: true,
  skip_empty_lines: true
});

const dataRows = rawRows.slice(1);
const today = todayString();

const fixedRows = dataRows.map(row => {
  let fixed = {};

  // Normal 12-column row
  headers.forEach((h, i) => {
    fixed[h] = row[i] || '';
  });

  // Fix corrupted rows like:
  // Company,Website,2,contact_form,submitted,submitted,manual confirmation
  if (!isNaN(Number(row[2])) && row.length === 7) {
    fixed = {
      company: row[0] || '',
      website: row[1] || '',
      status: row[4] || '',
      last_contacted: '',
      next_eligible: '',
      attempts: row[2] || '0',
      last_method: row[3] || '',
      result: row[5] || '',
      contact_name: '',
      email: '',
      linkedin: '',
      notes: row[6] || ''
    };
  }

  const status = (fixed.status || '').toLowerCase();
  const result = (fixed.result || '').toLowerCase();

  if (status === 'submitted' || result === 'submitted') {
    if (!fixed.last_contacted || fixed.last_contacted === 'N/A') {
      fixed.last_contacted = today;
    }

    if (!fixed.next_eligible || fixed.next_eligible === 'N/A') {
      fixed.next_eligible = addDays(fixed.last_contacted, 90);
    }
  }

  return fixed;
});

fs.writeFileSync(historyPath + '.backup', fs.readFileSync(historyPath));
fs.writeFileSync(historyPath, stringify(fixedRows, { header: true, columns: headers }));

console.log('✅ Repaired prospect-history.csv');
console.log('✅ Backup saved as prospect-history.csv.backup');