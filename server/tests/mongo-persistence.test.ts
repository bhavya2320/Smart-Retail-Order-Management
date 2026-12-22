import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { MongoClient } from 'mongodb';

// Runs only when TEST_MONGO_URI points at a reachable MongoDB server
// (e.g. TEST_MONGO_URI=mongodb://127.0.0.1:27017). A throwaway database is
// created for the run and dropped afterwards.
const mongoServer = process.env.TEST_MONGO_URI;
const dbName = `vyaparmitra_test_${process.pid}_${Date.now()}`;
const uri = mongoServer ? `${mongoServer.replace(/\/+$/, '')}/${dbName}` : '';
const describeMongo = mongoServer ? describe : describe.skip;

describeMongo('MongoDB persistence layer', () => {
  let db: any;
  let client: MongoClient;
  let collection: any;

  before(async () => {
    process.env.MONGO_URI = uri;
    process.env.NODE_ENV = 'test';
    const dbModule = await import('../db.ts');
    db = dbModule.db;
    const mongo = await import('../mongo.ts');
    await db.initialize();
    client = new MongoClient(uri);
    await client.connect();
    collection = client.db(dbName).collection('oms_state');
  });

  after(async () => {
    await client.db(dbName).dropDatabase();
    await client.close();
    const mongo = await import('../mongo.ts');
    await mongo.closeMongo();
    delete process.env.MONGO_URI;
  });

  it('commits a transaction to the shared state document', async () => {
    await db.transaction((state: any) => {
      state.shops.push({ id: 'shop_t1', name: 'Test Shop' });
    });
    const doc = await collection.findOne({ _id: 'state' });
    assert.equal(doc.version, 1);
    assert.equal(doc.state.shops.filter((s: any) => s.id === 'shop_t1').length, 1);
  });

  it('sees writes committed by another instance after sync', async () => {
    const doc = await collection.findOne({ _id: 'state' });
    const external = structuredClone(doc.state);
    external.shops.push({ id: 'shop_t2', name: 'External Shop' });
    const replaced = await collection.findOneAndReplace(
      { _id: 'state', version: doc.version },
      { version: doc.version + 1, state: external, updatedAt: new Date().toISOString() }
    );
    assert.ok(replaced);
    await db.sync();
    assert.equal(db.read((state: any) => state.shops.some((s: any) => s.id === 'shop_t2')), true);
  });

  it('serializes concurrent transactions without losing writes', async () => {
    const startVersion = (await collection.findOne({ _id: 'state' })).version;
    await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        db.transaction((state: any) => {
          state.shops.push({ id: `shop_c${i}`, name: `Concurrent ${i}` });
        })
      )
    );
    const doc = await collection.findOne({ _id: 'state' });
    assert.equal(doc.version, startVersion + 5);
    for (let i = 0; i < 5; i++) {
      assert.equal(doc.state.shops.filter((s: any) => s.id === `shop_c${i}`).length, 1);
    }
  });

  it('reloads committed state on a fresh cold start', async () => {
    const doc = await collection.findOne({ _id: 'state' });
    const external = structuredClone(doc.state);
    external.shops.push({ id: 'shop_cold', name: 'Cold Start Shop' });
    await collection.findOneAndReplace(
      { _id: 'state', version: doc.version },
      { version: doc.version + 1, state: external, updatedAt: new Date().toISOString() }
    );
    await db.initialize();
    assert.equal(db.read((state: any) => state.shops.some((s: any) => s.id === 'shop_cold')), true);
  });

  it('stores and streams uploads through GridFS', async () => {
    const { openUploadFromGridFs, saveValidatedImageDataUrl } = await import('../uploads.ts');
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('test-image-bytes')]);
    const url = await saveValidatedImageDataUrl(`data:image/png;base64,${png.toString('base64')}`, 'shop_test', 'product');
    assert.match(url, /^\/api\/v1\/uploads\/shop_test_product_[a-f0-9]+\.png$/);
    const fileName = url.split('/').pop()!;
    const { stream, contentType } = await openUploadFromGridFs(fileName);
    assert.equal(contentType, 'image/png');
    const chunks: Buffer[] = [];
    await new Promise<void>((resolve, reject) => {
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('end', () => resolve());
      stream.on('error', reject);
    });
    assert.deepEqual(Buffer.concat(chunks), png);
  });
});
