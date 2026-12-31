import { client, connect, db, customers, guides, slots, bookings, ledger } from './db.js';
import { migrate } from './migrate.js';

const HOUR = 60 * 60 * 1000;
const nextHour = Math.ceil(Date.now() / HOUR) * HOUR;
const hoursFromNow = (hours) => new Date(nextHour + hours * HOUR);

await client.connect();
await db.dropDatabase();
await connect();
await migrate();

await guides.insertMany([
  { _id: 'meera', name: 'Meera Joshi', speciality: 'Career guidance', pricePaise: 59900 },
  { _id: 'kabir', name: 'Kabir Anand', speciality: 'Relationship guidance', pricePaise: 79900 },
]);

await slots.insertMany([
  { _id: 'meera-past', guideId: 'meera', startsAt: hoursFromNow(-48) },
  { _id: 'meera-soon', guideId: 'meera', startsAt: hoursFromNow(0) },
  { _id: 'meera-1', guideId: 'meera', startsAt: hoursFromNow(20) },
  { _id: 'meera-2', guideId: 'meera', startsAt: hoursFromNow(26) },
  { _id: 'meera-3', guideId: 'meera', startsAt: hoursFromNow(45) },
  { _id: 'meera-4', guideId: 'meera', startsAt: hoursFromNow(70) },
  { _id: 'meera-5', guideId: 'meera', startsAt: hoursFromNow(165) },
  { _id: 'meera-6', guideId: 'meera', startsAt: hoursFromNow(240) },
  { _id: 'kabir-1', guideId: 'kabir', startsAt: hoursFromNow(22) },
  { _id: 'kabir-2', guideId: 'kabir', startsAt: hoursFromNow(47) },
  { _id: 'kabir-3', guideId: 'kabir', startsAt: hoursFromNow(71) },
  { _id: 'kabir-4', guideId: 'kabir', startsAt: hoursFromNow(167) },
  { _id: 'kabir-5', guideId: 'kabir', startsAt: hoursFromNow(242) },
]);

// Meera charged Rs 499 when these bookings were made.
await bookings.insertMany([
  { _id: 'booking-past', customerId: 'asha', guideId: 'meera', slotId: 'meera-past', status: 'completed', pricePaise: 49900, createdAt: hoursFromNow(-96) },
  { _id: 'booking-soon', customerId: 'asha', guideId: 'meera', slotId: 'meera-soon', status: 'booked', pricePaise: 49900, createdAt: hoursFromNow(-72) },
  { _id: 'booking-upcoming', customerId: 'asha', guideId: 'meera', slotId: 'meera-1', status: 'booked', pricePaise: 49900, createdAt: hoursFromNow(-70) },
  { _id: 'booking-cancelled', customerId: 'ravi', guideId: 'meera', slotId: 'meera-2', status: 'cancelled', pricePaise: 49900, createdAt: hoursFromNow(-60) },
]);

await ledger.insertMany([
  { customerId: 'asha', type: 'recharge', amountPaise: 300000, createdAt: hoursFromNow(-100) },
  { customerId: 'asha', bookingId: 'booking-past', type: 'booking', amountPaise: -49900, createdAt: hoursFromNow(-96) },
  { customerId: 'asha', bookingId: 'booking-soon', type: 'booking', amountPaise: -49900, createdAt: hoursFromNow(-72) },
  { customerId: 'asha', bookingId: 'booking-upcoming', type: 'booking', amountPaise: -49900, createdAt: hoursFromNow(-70) },
  { customerId: 'ravi', type: 'recharge', amountPaise: 150000, createdAt: hoursFromNow(-80) },
  { customerId: 'ravi', bookingId: 'booking-cancelled', type: 'booking', amountPaise: -49900, createdAt: hoursFromNow(-60) },
  { customerId: 'ravi', bookingId: 'booking-cancelled', type: 'refund', amountPaise: 49900, createdAt: hoursFromNow(-50) },
]);

await customers.insertMany([
  { _id: 'asha', name: 'Asha', balancePaise: 150300 },
  { _id: 'ravi', name: 'Ravi', balancePaise: 150000 },
]);

console.log('Sample data is ready.');
await client.close();
