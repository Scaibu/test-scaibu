import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

// A private database and port, so a running copy of the project is never touched.
const HOUR = 60 * 60 * 1000;
const PRICE = 59900;
const at = (hours) => new Date(Date.now() + hours * HOUR);

let replica, server, origin, data;

async function freePort() {
  const probe = createServer().listen(0);
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  return port;
}

async function startApi() {
  const port = await freePort();
  origin = 'http://127.0.0.1:' + port;
  server = spawn(process.execPath, [fileURLToPath(new URL('../src/server.js', import.meta.url))], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await once(server.stdout, 'data');
}

async function stopApi() {
  server.kill();
  await once(server, 'exit');
}

before(async () => {
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
  process.env.MONGO_URL = replica.getUri();
  process.env.DB_NAME = 'consultation_desk_test';
  data = await import('../src/db.js');
  await data.connect();
});

after(async () => {
  await data.client.close();
  await replica.stop();
});

beforeEach(async (t) => {
  await data.db.dropDatabase();
  await data.guides.insertOne({ _id: 'meera', name: 'Meera', pricePaise: PRICE });
  await data.slots.insertMany(
    [['soon', 1], ['a', 20], ['b', 30], ['c', 40], ['d', 50]].map(([_id, h]) => ({ _id, guideId: 'meera', startsAt: at(h) })),
  );
  for (const _id of ['asha', 'ravi']) {
    await data.customers.insertOne({ _id, name: _id, balancePaise: 200000 });
    await data.ledger.insertOne({ customerId: _id, type: 'recharge', amountPaise: 200000, createdAt: new Date() });
  }
  if (!t.name.startsWith('old data')) await startApi();
});

async function api(customer, path, body) {
  const response = await fetch(origin + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-customer-id': customer, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

const statuses = (results) => results.map((r) => r.status).sort();
const balance = async (id) => (await data.customers.findOne({ _id: id })).balancePaise;

async function walletsMatch() {
  for (const { _id, balancePaise } of await data.customers.find().toArray()) {
    const entries = await data.ledger.find({ customerId: _id }).toArray();
    assert.equal(balancePaise, entries.reduce((sum, e) => sum + e.amountPaise, 0), 'wallet of ' + _id);
  }
}

async function withApi(run) {
  try {
    await run();
    await walletsMatch();
  } finally {
    await stopApi();
  }
}

test('two customers and repeated taps on one slot give one booking and one charge', () => withApi(async () => {
  const results = await Promise.all(['asha', 'ravi', 'asha', 'ravi', 'asha'].map((c) => api(c, '/bookings', { slotId: 'a' })));
  assert.deepEqual(statuses(results), [201, 409, 409, 409, 409]);
  assert.equal(await data.bookings.countDocuments(), 1);
  assert.equal((await balance('asha')) + (await balance('ravi')), 400000 - PRICE);
}));

test('parallel bookings cannot overdraw a wallet', () => withApi(async () => {
  await data.guides.updateOne({ _id: 'meera' }, { $set: { pricePaise: 150000 } });
  const results = await Promise.all(['a', 'b', 'c'].map((slotId) => api('asha', '/bookings', { slotId })));
  assert.deepEqual(statuses(results), [201, 402, 402]);
  assert.equal(await balance('asha'), 50000);
}));

test('parallel cancels refund the price paid once, and free the slot', () => withApi(async () => {
  const { body } = await api('asha', '/bookings', { slotId: 'a' });
  await data.guides.updateOne({ _id: 'meera' }, { $set: { pricePaise: 99900 } });
  const results = await Promise.all([1, 2, 3, 4].map(() => api('asha', `/bookings/${body.id}/cancel`, {})));
  assert.deepEqual(statuses(results), [200, 409, 409, 409]);
  assert.equal(await balance('asha'), 200000);
  assert.equal((await api('ravi', '/bookings', { slotId: 'a' })).status, 201);
}));

test('bad input and a changed price are refused without charging', () => withApi(async () => {
  assert.equal((await api('asha', '/bookings', { slotId: { $ne: null } })).status, 400);
  assert.equal((await api('asha', '/bookings', { slotId: 'soon' })).status, 409);
  assert.equal((await api('asha', '/bookings', { slotId: 'a', expectedPricePaise: 100 })).status, 409);
  for (const pricePaise of [-1, 0, 1.5, '499', null]) {
    assert.equal((await api('asha', '/guides/meera/price', { pricePaise })).status, 400);
  }
  assert.equal(await balance('asha'), 200000);
}));

const move = (customer, id, slotId) => api(customer, `/bookings/${id}/reschedule`, { slotId });
const book = async (customer, slotId) => (await api(customer, '/bookings', { slotId })).body.id;

test('racing moves and bookings never share a slot or touch the wallet', () => withApi(async () => {
  const [mine, theirs] = [await book('asha', 'a'), await book('ravi', 'b')];
  assert.deepEqual(statuses(await Promise.all([move('asha', mine, 'c'), move('ravi', theirs, 'c')])), [200, 409]);
  const rows = await data.bookings.find().toArray();
  assert.equal(new Set(rows.map((row) => row.slotId)).size, 2);
  const [move2, taken] = await Promise.all([move('asha', mine, 'd'), api('ravi', '/bookings', { slotId: 'd' })]);
  assert.equal([move2.status === 200, taken.status === 201].filter(Boolean).length, 1);
  assert.equal(await data.ledger.countDocuments({ type: 'refund' }), 0);
}));

test('repeated taps use one move, and moves stop at two', () => withApi(async () => {
  const id = await book('asha', 'a');
  const taps = await Promise.all([1, 2, 3].map(() => move('asha', id, 'b')));
  assert.deepEqual(statuses(taps), [200, 200, 200]);
  assert.equal(taps[0].body.movesLeft, 1);
  await data.guides.updateOne({ _id: 'meera' }, { $set: { pricePaise: 99900 } });
  assert.equal((await move('asha', id, 'c')).body.pricePaise, PRICE);
  assert.equal((await move('asha', id, 'd')).status, 409);
  assert.equal((await move('ravi', id, 'd')).status, 404);
  assert.equal((await move('asha', id, { $ne: null })).status, 400);
  assert.equal(await balance('asha'), 200000 - PRICE);
  assert.equal((await api('asha', '/guides/meera/desk')).body.sessions[0].previousStartsAt !== null, true);
}));

test('a move racing a cancel ends cancelled with one refund', () => withApi(async () => {
  const id = await book('asha', 'a');
  await Promise.all([move('asha', id, 'b'), api('asha', `/bookings/${id}/cancel`, {})]);
  assert.equal((await data.bookings.findOne({ _id: id })).status, 'cancelled');
  assert.equal(await balance('asha'), 200000);
  assert.equal((await move('asha', id, 'c')).status, 409);
}));

test('a session close to its start cannot be moved, and nothing moves into one', () => withApi(async () => {
  const id = await book('asha', 'a');
  assert.equal((await move('asha', id, 'soon')).status, 409);
  await data.slots.updateOne({ _id: 'a' }, { $set: { startsAt: at(1) } });
  assert.equal((await move('asha', id, 'b')).status, 409);
}));

test('old data is repaired on start, and a second start changes nothing', async () => {
  await data.bookings.createIndex({ slotId: 1 }, { unique: true });
  const booking = (_id, slotId, status) => ({ _id, customerId: 'asha', guideId: 'meera', slotId, status, createdAt: new Date() });
  const entry = (bookingId, type, amountPaise) => ({ customerId: 'asha', bookingId, type, amountPaise, createdAt: new Date() });
  await data.bookings.insertMany([
    booking('kept', 'a', 'booked'),
    booking('short', 'b', 'cancelled'),
    booking('unmarked', 'c', 'booked'),
  ]);
  await data.ledger.insertMany([
    entry('kept', 'booking', -49900),
    entry('short', 'booking', -49900), entry('short', 'refund', 40000),
    entry('unmarked', 'booking', -49900), entry('unmarked', 'refund', 49900),
    entry('orphan', 'booking', -49900),
  ]);
  // Debited once more than the entries show.
  await data.customers.updateOne({ _id: 'asha' }, { $set: { balancePaise: 200000 - 4 * 49900 + 89900 - 1000 } });

  for (let start = 0; start < 2; start++) {
    await startApi();
    await withApi(async () => {
      assert.equal(await balance('asha'), 200000 - 49900);
      assert.equal(await data.ledger.countDocuments(), 10);
    });
  }
  assert.equal((await data.bookings.findOne({ _id: 'kept' })).pricePaise, 49900);
  assert.equal((await data.bookings.findOne({ _id: 'unmarked' })).status, 'cancelled');
  await data.bookings.insertOne({ ...booking('again', 'b', 'booked'), pricePaise: 1 });
});
