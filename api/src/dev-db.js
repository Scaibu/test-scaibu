import { mkdirSync } from 'node:fs';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const dbPath = new URL('../.data', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
mkdirSync(decodeURIComponent(dbPath), { recursive: true });

const server = await MongoMemoryReplSet.create({
  replSet: { name: 'rs0', count: 1, storageEngine: 'wiredTiger' },
  instanceOpts: [{ port: 27018, dbPath: decodeURIComponent(dbPath) }],
});
console.log('MongoDB is ready on port 27018. Keep this terminal open.');

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    await server.stop({ doCleanup: false });
    process.exit(0);
  });
}
