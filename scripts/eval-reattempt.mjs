import { readFile } from 'node:fs/promises';
import { parseReattemptText } from '../server/src/ndr/reattempt-parser.ts';

// Narrow offline diagnostic: one first customer turn for gold reattempt cases.
// It is not a conversation, endpoint, cost, or end-to-end evaluation.
const path = process.argv[2];
if (!path) throw new Error('Usage: node scripts/eval-reattempt.mjs PATH_TO_JSONL');
const now = new Date('2026-12-21T12:00:00Z'); // Monday: all offsets 0–3 are non-Sunday.
const lines = (await readFile(path, 'utf8')).split(/\r?\n/).filter(Boolean);
let total = 0, extracted = 0, correct = 0, skipped = 0, otherTurns = 0, otherExtracted = 0;
for (const line of lines) {
  const row = JSON.parse(line);
  if (row.gold?.action !== 'reattempt') {
    const other = Array.isArray(row.customer_turns) ? row.customer_turns[0] : null;
    if (typeof other === 'string') { otherTurns++; if (parseReattemptText(other, now).ok) otherExtracted++; }
    continue;
  }
  const offset = row.gold.day_offset;
  const slot = row.gold.slot;
  const turn = Array.isArray(row.customer_turns) ? row.customer_turns[0] : null;
  if (!Number.isInteger(offset) || offset < 0 || offset > 3 || !['morning', 'afternoon', 'evening'].includes(slot) || typeof turn !== 'string') { skipped++; continue; }
  total++;
  const expected = new Date(Date.UTC(2026, 11, 21 + offset)).toISOString().slice(0, 10);
  const result = parseReattemptText(turn, now);
  if (result.ok) {
    extracted++;
    if (result.value.date === expected && result.value.slot === slot) correct++;
  }
}
console.log(JSON.stringify({ scope: 'first turn of eligible gold reattempt cases only', total, extracted, correct, wrong: extracted - correct, unparsed: total - extracted, skipped, otherTurns, otherExtracted }, null, 2));
