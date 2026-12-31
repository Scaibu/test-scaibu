import { MongoClient } from 'mongodb';

const url = process.env.MONGO_URL ?? 'mongodb://127.0.0.1:27018/?replicaSet=rs0';

export const client = new MongoClient(url);
export const db = client.db(process.env.DB_NAME ?? 'consultation_desk');

export const customers = db.collection('customers');
export const guides = db.collection('guides');
export const slots = db.collection('slots');
export const bookings = db.collection('bookings');
export const ledger = db.collection('ledger');

export async function connect() {
  await client.connect();
  await bookings.createIndex({ slotId: 1 }, { unique: true });
}
