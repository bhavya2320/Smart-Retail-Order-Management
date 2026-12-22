import { createExpressApp } from '../server/app.ts';
import { db } from '../server/db.ts';
import { isMongoEnabled } from '../server/mongo.ts';

let appPromise: Promise<ReturnType<typeof createExpressApp>> | null = null;

function getApp(): Promise<ReturnType<typeof createExpressApp>> {
  if (!appPromise) {
    appPromise = (async () => {
      const isDeployed = Boolean(process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'development');
      if (isDeployed && !isMongoEnabled()) {
        throw new Error(
          'MONGO_URI must be configured for Vercel deployments. The JSON ledger fallback only supports local development.'
        );
      }
      await db.initialize();
      return createExpressApp();
    })().catch((err) => {
      // Allow the next request on this instance to retry initialization.
      appPromise = null;
      throw err;
    });
  }
  return appPromise;
}

export default async function handler(req: any, res: any): Promise<void> {
  const app = await getApp();
  app(req, res);
}
