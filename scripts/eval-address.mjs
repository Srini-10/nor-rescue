import { readFile } from 'node:fs/promises';
import { parseAddressText } from '../server/src/ndr/address-parser.ts';
// First-turn parsing diagnostic only, using the record's city as trusted context.
const path = process.argv[2];
if (!path) throw new Error('Usage: node scripts/eval-address.mjs PATH_TO_JSONL');
const rows = (await readFile(path, 'utf8')).split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
const normalize = value => typeof value === 'string' ? value.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim() : '';
let total = 0, extracted = 0, exact = 0, skipped = 0, otherTurns = 0, otherExtracted = 0;
for (const row of rows) {
  const turn = Array.isArray(row.customer_turns) ? row.customer_turns[0] : null;
  if (row.gold?.action !== 'address_update') {
    if (typeof turn === 'string' && typeof row.city === 'string') { otherTurns++; if (parseAddressText(turn, row.city).ok) otherExtracted++; }
    continue;
  }
  if (typeof turn !== 'string' || typeof row.city !== 'string' || typeof row.gold.line1 !== 'string' || typeof row.gold.pincode !== 'string') { skipped++; continue; }
  total++;
  const result = parseAddressText(turn, row.city);
  if (result.ok) {
    extracted++;
    if (normalize(result.value.line1) === normalize(row.gold.line1) && normalize(result.value.landmark) === normalize(row.gold.landmark) && result.value.pincode === row.gold.pincode) exact++;
  }
}
console.log(JSON.stringify({ scope: 'first turn of gold address updates; city supplied as context', total, extracted, exact, different: extracted - exact, unparsed: total - extracted, skipped, otherTurns, otherExtracted }, null, 2));
