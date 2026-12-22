import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { closeMongo, getMongoClient, getMongoDb, getMongoUri, getUploadsBucket } from '../mongo.ts';

const STATE_COLLECTION = 'oms_state';
const STATE_ID = 'state';

interface MongoStateDoc {
  _id: string;
  version: number;
  state: Record<string, unknown>;
  updatedAt: string;
}
const COUNT_KEYS = [
  'shops',
  'users',
  'products',
  'skuVariants',
  'customers',
  'orders',
  'orderItems',
  'stockMovements',
  'stockReservations',
  'pickPackTasks',
  'deliveries',
  'returns',
  'refunds',
  'notifications',
  'auditLogs',
  'categories',
  'subcategories',
  'repeatOrderTemplates',
] as const;

function contentTypeFor(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return 'image/png';
}

function summarize(state: Record<string, unknown>): string {
  return COUNT_KEYS.map((key) => `${key}=${Array.isArray(state[key]) ? (state[key] as unknown[]).length : 0}`).join(' ');
}

async function main(): Promise<void> {
  if (!getMongoUri()) {
    console.error('MONGO_URI is required (set it in the environment or .env).');
    process.exit(1);
  }
  const sourcePath = process.env.OMS_DB_PATH
    ? path.resolve(process.env.OMS_DB_PATH)
    : path.resolve(process.cwd(), 'data', 'oms_db.json');
  if (!fs.existsSync(sourcePath)) {
    console.error(`JSON database not found at ${sourcePath}`);
    process.exit(1);
  }
  const source = JSON.parse(fs.readFileSync(sourcePath, 'utf-8')) as Record<string, unknown>;
  const db = await getMongoDb();
  const collection = db.collection<MongoStateDoc>(STATE_COLLECTION);

  const existing = await collection.findOne<{ version: number; state: Record<string, unknown> }>({ _id: STATE_ID });
  if (existing) {
    console.log(`oms_state already exists (version ${existing.version}); skipping state migration to avoid duplication.`);
  } else {
    await collection.insertOne({ _id: STATE_ID, version: 1, state: source, updatedAt: new Date().toISOString() });
    console.log('Migrated JSON state into MongoDB oms_state (version 1).');
  }

  const uploadsDir = path.resolve(process.cwd(), 'data', 'uploads');
  const bucket = getUploadsBucket(db);
  let uploaded = 0;
  let skipped = 0;
  if (fs.existsSync(uploadsDir)) {
    for (const fileName of fs.readdirSync(uploadsDir)) {
      const fullPath = path.join(uploadsDir, fileName);
      if (!fs.statSync(fullPath).isFile()) continue;
      const already = await db.collection('uploads.files').findOne({ filename: fileName });
      if (already) {
        skipped += 1;
        continue;
      }
      await new Promise<void>((resolve, reject) => {
        const stream = bucket.openUploadStream(fileName, {
          metadata: { contentType: contentTypeFor(fileName), migratedAt: new Date().toISOString() },
        });
        stream.once('error', reject);
        stream.once('finish', () => resolve());
        stream.end(fs.readFileSync(fullPath));
      });
      uploaded += 1;
    }
  }

  const migrated = await collection.findOne<{ state: Record<string, unknown> }>({ _id: STATE_ID });
  const migratedState = migrated?.state ?? {};
  console.log('JSON source:', summarize(source));
  console.log('MongoDB    :', summarize(migratedState));
  console.log(`Uploads: uploaded=${uploaded} skipped(existing)=${skipped}`);

  const mismatch = COUNT_KEYS.some((key) => {
    const a = Array.isArray(source[key]) ? (source[key] as unknown[]).length : 0;
    const b = Array.isArray(migratedState[key]) ? (migratedState[key] as unknown[]).length : 0;
    return a !== b;
  });
  if (mismatch) {
    console.error('VERIFY FAILED: MongoDB state does not match the JSON source.');
    process.exitCode = 1;
  } else {
    console.log('VERIFY OK: MongoDB state matches the JSON source.');
  }
  await closeMongo();
  void getMongoClient;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
