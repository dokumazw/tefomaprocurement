// Development only. Registers "Acme Industrial" (code ACME) as a business unit in the
// DEVELOPMENT registry, with its own dev database, answering at acme.localhost so the
// sign-in page looks the way it does at an organisation's own address. Used only to
// photograph the product for the user manual and sales deck with fictional data.
//
//   npx tsx register-acme.mts            # register (idempotent)
//   npx tsx register-acme.mts --remove   # take it out of the registry again
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
// The repo's api folder, four levels up from docs/USER MANUAL/source/demo.
const API_DIR = fileURLToPath(new URL('../../../../api/', import.meta.url)).replace(/\\/g, '/');
const require = createRequire(API_DIR + 'package.json');
const mongoose = (await import(pathToFileURL(require.resolve('mongoose')).href)).default;
const src = (p: string) => import(pathToFileURL(API_DIR + 'src/' + p).href);
const { loadEnvFiles } = await src('config/loadEnv.ts');
loadEnvFiles();
const { getAppEnv } = await src('config/env.ts').catch(() => ({ getAppEnv: () => process.env.APP_ENV || 'development' }));
const { platformDbName } = await src('tenancy/connections.ts');

const env = getAppEnv();
const platform = platformDbName();
if (env !== 'development' || !platform.includes('development')) {
  console.log(`Refusing: this is for development only (APP_ENV=${env}, platform ${platform}).`);
  process.exit(1);
}

await mongoose.connect(process.env.MONGODB_URI!);
const sbus = mongoose.connection.useDb(platform, { useCache: true }).collection('sbus');

if (process.argv.includes('--remove')) {
  const r = await sbus.deleteOne({ code: 'ACME' });
  console.log(`Removed ${r.deletedCount} registry entry from ${platform}.`);
} else {
  const now = new Date();
  await sbus.updateOne(
    { code: 'ACME' },
    {
      $set: {
        name: 'Acme Industrial',
        country: 'ZW',
        baseCurrency: 'USD',
        status: 'active',
        domains: ['acme.localhost'],
        dbName: 'sourceline-development-acme',
        branding: {
          legalName: 'Acme Industrial (Pvt) Ltd',
          address: '14 Example Road, Southerton, Harare',
          vatNumber: '10000000'
        },
        approvalPolicy: { cooThresholdUsd: 5000 },
        updatedAt: now
      },
      $setOnInsert: { code: 'ACME', createdAt: now }
    },
    { upsert: true }
  );
  const doc = await sbus.findOne({ code: 'ACME' }, { projection: { _id: 0, code: 1, name: 1, dbName: 1, domains: 1, status: 1 } });
  console.log(`Registered in ${platform}:`, JSON.stringify(doc));
}
await mongoose.disconnect();
