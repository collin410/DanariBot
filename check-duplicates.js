const fs = require('fs');
const { parse } = require('csv-parse/sync');

function domain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

const prospects = parse(fs.readFileSync('prospects.csv'), {
  columns: true,
  skip_empty_lines: true
});

const history = parse(fs.readFileSync('prospect-history.csv'), {
  columns: true,
  skip_empty_lines: true
});

console.log('\n========== DUPLICATE SAFETY CHECK ==========\n');

for (const p of prospects) {
  const pDomain = domain(p.website);
  const pName = (p.company || '').toLowerCase();

  const match = history.find(h => {
    const hDomain = domain(h.website);
    const hName = (h.company || '').toLowerCase();

    return (
      hName === pName ||
      (pDomain && hDomain && pDomain === hDomain)
    );
  });

  if (match) {
    console.log(`⚠️ DO NOT CONTACT: ${p.company}`);
    console.log(`   Matches history: ${match.company}`);
    console.log(`   Status: ${match.status}`);
    console.log(`   Last contacted: ${match.last_contacted || 'N/A'}`);
    console.log(`   Next eligible: ${match.next_eligible || 'N/A'}`);
    console.log('');
  } else {
    console.log(`✅ OK TO CHECK: ${p.company}`);
  }
}

console.log('\n============================================\n');