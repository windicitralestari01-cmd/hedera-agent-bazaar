/**
 * Unit tests for the pure negotiation engine + tinybars formatting.
 * Run:  npx tsx test/negotiate.test.ts   (from seller/)
 */
import { negotiate, MAX_ROUNDS } from '../src/negotiate.js';
import { getService, tinybarsToHbar } from '../src/catalog.js';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.error(`  ✗ ${name}`, extra ?? '');
  }
}

const svc = getService('hbar-price-analysis')!; // list 10_000_000, floor 5_000_000
console.log('Service:', svc.id, 'list', svc.listPriceTinybars, 'floor', svc.floorTinybars);

// 1. Offer at list → accept at list.
check(
  'offer >= list accepts at list',
  negotiate({ service: svc, offerTinybars: 10_000_000, round: 1 }).status === 'accepted',
);
// 2. Offer above list → still list price.
{
  const o = negotiate({ service: svc, offerTinybars: 12_000_000, round: 1 });
  check(
    'offer above list accepts at list price',
    o.status === 'accepted' && o.agreedPriceTinybars === 10_000_000,
    o,
  );
}
// 3. Offer at 50% (5M = floor) → counter at midpoint 7.5M.
{
  const o = negotiate({ service: svc, offerTinybars: 5_000_000, round: 1 });
  check(
    '50% offer counters at midpoint',
    o.status === 'counter' && o.counterPriceTinybars === 7_500_000,
    o,
  );
}
// 4. Offer below floor → counter at floor.
{
  const o = negotiate({ service: svc, offerTinybars: 1_000_000, round: 1 });
  check(
    'below-floor offer counters at floor',
    o.status === 'counter' && o.counterPriceTinybars === 5_000_000,
    o,
  );
}
// 5. Buyer meets the counter → accepted at counter price.
{
  const o = negotiate({
    service: svc,
    offerTinybars: 7_500_000,
    round: 2,
    lastCounterTinybars: 7_500_000,
  });
  check(
    'meeting the counter accepts at counter price',
    o.status === 'accepted' && o.agreedPriceTinybars === 7_500_000,
    o,
  );
}
// 6. Full 3-round haggle: 5M → 7.5M → 8.75M → accept.
{
  const r1 = negotiate({ service: svc, offerTinybars: 5_000_000, round: 1 });
  const c1 = r1.status === 'counter' ? r1.counterPriceTinybars : -1;
  const r2 = negotiate({ service: svc, offerTinybars: c1, round: 2, lastCounterTinybars: c1 });
  check('round 2 accepts the round-1 counter', r2.status === 'accepted', r2);
}
// 7. No deal after MAX_ROUNDS.
{
  const o = negotiate({ service: svc, offerTinybars: 5_000_000, round: MAX_ROUNDS });
  check('final round without acceptance rejects', o.status === 'rejected', o);
}
// 8. Round beyond max rejects.
check(
  'round > MAX_ROUNDS rejects',
  negotiate({ service: svc, offerTinybars: 10_000_000, round: MAX_ROUNDS + 1 }).status ===
    'rejected',
);
// 9. Invalid offer rejects.
check(
  'zero offer rejects',
  negotiate({ service: svc, offerTinybars: 0, round: 1 }).status === 'rejected',
);
// 10. tinybars formatting.
check('10_000_000 tinybars = 0.1 HBAR', tinybarsToHbar(10_000_000) === '0.1');
check('5_000_000 tinybars = 0.05 HBAR', tinybarsToHbar(5_000_000) === '0.05');
check('100_000_000 tinybars = 1 HBAR', tinybarsToHbar(100_000_000) === '1');
check('1 tinybar = 0.00000001 HBAR', tinybarsToHbar(1) === '0.00000001');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
