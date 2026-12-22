import { GridFSBucket, MongoClient, type Db } from 'mongodb';

let clientPromise: Promise<MongoClient> | null = null;

export function getMongoUri(): string | undefined {
  const uri = process.env.MONGO_URI?.trim();
  return uri || undefined;
}

export function isMongoEnabled(): boolean {
  return Boolean(getMongoUri());
}

export function getMongoDbName(uri: string): string {
  const explicit = process.env.MONGO_DB_NAME?.trim();
  if (explicit) return explicit;
  try {
    const parsed = new URL(uri);
    const fromPath = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
    if (fromPath) return fromPath;
  } catch {
    // Fall back to the default name below.
  }
  return 'vyaparmitra';
}

export async function getMongoClient(): Promise<MongoClient> {
  if (!clientPromise) {
    const uri = getMongoUri();
    if (!uri) throw new Error('MONGO_URI is not configured.');
    const client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 8000,
      connectTimeoutMS: 8000,
      maxPoolSize: 10,
    });
    // Never cache a failed connection: the next request retries cleanly.
    clientPromise = client.connect().catch((err) => {
      clientPromise = null;
      throw err;
    });
  }
  return clientPromise;
}

export async function getMongoDb(): Promise<Db> {
  const client = await getMongoClient();
  return client.db(getMongoDbName(getMongoUri()!));
}

export function getUploadsBucket(db: Db): GridFSBucket {
  return new GridFSBucket(db, { bucketName: 'uploads' });
}

export async function closeMongo(): Promise<void> {
  if (clientPromise) {
    const client = await clientPromise.catch(() => null);
    if (client) await client.close();
    clientPromise = null;
  }
}
