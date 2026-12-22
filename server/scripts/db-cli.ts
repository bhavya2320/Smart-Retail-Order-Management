import { db } from '../db.ts';
import { buildDynamicSeedState } from '../seed-engine.ts';
import { formatVerificationReport, verifyDatabaseIntegrity } from '../verify.ts';

const cmd = process.argv[2] || 'verify';
const args = process.argv.slice(3);

if (cmd === 'seed') {
  if (process.env.NODE_ENV === 'production') {
    console.error('Refusing to run development seed in production.');
    process.exit(1);
  }
  const existing = db.read((state) => ({ count: state.shops.length, meta: state.seedMeta }));
  if (existing.count > 0 && (existing.meta?.version ?? 0) >= 4) {
    console.log(`Already seeded with batch ${existing.meta?.seedBatchId}. Skipping (idempotent).`);
    process.exit(0);
  }
  const seedState = buildDynamicSeedState({ environment: 'development' });
  db.resetForTest(seedState);
  console.log(`Seed completed: ${seedState.seedMeta?.seedBatchId}`);
  console.log(formatVerificationReport(verifyDatabaseIntegrity(seedState)));
} else if (cmd === 'reset') {
  if (process.env.NODE_ENV === 'production') {
    console.error('Refusing to reset database in production.');
    process.exit(1);
  }
  const confirmed = args.includes('--confirm=YES') || process.env.CONFIRM_RESET === 'YES';
  if (!confirmed) {
    console.error('Reset aborted. Pass --confirm=YES (or CONFIRM_RESET=YES) to confirm development reset.');
    process.exit(1);
  }
  const seedState = buildDynamicSeedState({ environment: 'development' });
  db.resetForTest(seedState);
  console.log(`Development database reset and reseeded: ${seedState.seedMeta?.seedBatchId}`);
  console.log(formatVerificationReport(verifyDatabaseIntegrity(seedState)));
} else if (cmd === 'verify') {
  const report = db.read((state) => verifyDatabaseIntegrity(state));
  console.log(formatVerificationReport(report));
  process.exit(report.ok ? 0 : 1);
} else {
  console.error(`Unknown command: ${cmd}. Use seed | reset | verify.`);
  process.exit(1);
}
