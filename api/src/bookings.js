import { randomUUID } from 'node:crypto';
import { customers, guides, slots, bookings, ledger } from './db.js';

const NOTICE_MS = 2 * 60 * 60 * 1000;

export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function hasEnoughNotice(slot) {
  return slot.startsAt.getTime() - Date.now() >= NOTICE_MS;
}

export async function listSlots(guideId) {
  const guideSlots = await slots
    .find({ guideId, startsAt: { $gte: new Date(Date.now() + NOTICE_MS) } })
    .sort({ startsAt: 1 })
    .toArray();
  const taken = await bookings
    .find({ slotId: { $in: guideSlots.map((slot) => slot._id) } })
    .toArray();
  const takenIds = new Set(taken.map((booking) => booking.slotId));
  return guideSlots.map((slot) => ({
    id: slot._id,
    startsAt: slot.startsAt,
    available: !takenIds.has(slot._id),
  }));
}

export async function listBookings(customerId) {
  const rows = await bookings.find({ customerId }).sort({ createdAt: -1 }).toArray();
  return Promise.all(rows.map(toResponse));
}

async function toResponse(booking) {
  const guide = await guides.findOne({ _id: booking.guideId });
  const slot = await slots.findOne({ _id: booking.slotId });
  return {
    id: booking._id,
    guideId: guide._id,
    guideName: guide.name,
    slotId: slot._id,
    startsAt: slot.startsAt,
    status: booking.status,
    pricePaise: guide.pricePaise,
  };
}

export async function createBooking(customerId, slotId) {
  const slot = await slots.findOne({ _id: slotId });
  if (!slot) throw new RequestError(404, 'Slot not found');
  if (!hasEnoughNotice(slot)) {
    throw new RequestError(409, 'This slot starts in less than two hours');
  }

  const guide = await guides.findOne({ _id: slot.guideId });
  const customer = await customers.findOneAndUpdate(
    { _id: customerId, balancePaise: { $gte: guide.pricePaise } },
    { $inc: { balancePaise: -guide.pricePaise } },
  );
  if (!customer) throw new RequestError(402, 'Not enough wallet balance');

  const booking = {
    _id: randomUUID(),
    customerId,
    guideId: guide._id,
    slotId,
    status: 'booked',
    createdAt: new Date(),
  };
  await ledger.insertOne({
    customerId,
    bookingId: booking._id,
    type: 'booking',
    amountPaise: -guide.pricePaise,
    createdAt: new Date(),
  });
  await bookings.insertOne(booking);
  return toResponse(booking);
}

export async function cancelBooking(customerId, bookingId) {
  const booking = await bookings.findOne({ _id: bookingId, customerId });
  if (!booking) throw new RequestError(404, 'Booking not found');
  if (booking.status === 'completed') {
    throw new RequestError(409, 'Completed bookings cannot be cancelled');
  }
  const slot = await slots.findOne({ _id: booking.slotId });
  if (!hasEnoughNotice(slot)) {
    throw new RequestError(409, 'Bookings cannot be cancelled within two hours of the start');
  }

  const guide = await guides.findOne({ _id: booking.guideId });
  await customers.updateOne(
    { _id: customerId },
    { $inc: { balancePaise: guide.pricePaise } },
  );
  await ledger.insertOne({
    customerId,
    bookingId,
    type: 'refund',
    amountPaise: guide.pricePaise,
    createdAt: new Date(),
  });
  await bookings.updateOne({ _id: bookingId }, { $set: { status: 'cancelled' } });
  return toResponse({ ...booking, status: 'cancelled' });
}
