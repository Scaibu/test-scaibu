import { randomUUID } from 'node:crypto';
import { customers, guides, slots, bookings, ledger, transaction } from './db.js';

const NOTICE_MS = 2 * 60 * 60 * 1000;
// Enough for a real change of plans, too few to keep parking a paid session on slot after slot.
const MAX_MOVES = 2;

export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function hasEnoughNotice(slot) {
  return slot.startsAt.getTime() - Date.now() >= NOTICE_MS;
}

// A session that has started counts as completed.
export function statusOf(booking, slot) {
  return booking.status === 'booked' && slot.startsAt.getTime() <= Date.now() ? 'completed' : booking.status;
}

export async function listSlots(guideId) {
  const guideSlots = await slots
    .find({ guideId, startsAt: { $gte: new Date(Date.now() + NOTICE_MS) } })
    .sort({ startsAt: 1 })
    .toArray();
  const taken = await bookings
    .find({ slotId: { $in: guideSlots.map((slot) => slot._id) }, status: { $ne: 'cancelled' } })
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
  const status = statusOf(booking, slot);
  const moves = booking.moves ?? [];
  const canCancel = status === 'booked' && hasEnoughNotice(slot);
  return {
    id: booking._id,
    guideId: guide._id,
    guideName: guide.name,
    slotId: slot._id,
    startsAt: slot.startsAt,
    status,
    pricePaise: booking.pricePaise,
    canCancel,
    canReschedule: canCancel && moves.length < MAX_MOVES,
    movesLeft: MAX_MOVES - moves.length,
    changeableUntil: new Date(slot.startsAt.getTime() - NOTICE_MS),
    previousStartsAt: moves.at(-1)?.fromStartsAt ?? null,
  };
}

export async function createBooking(customerId, slotId, expectedPricePaise) {
  // Anything but text could be read by the database as a query.
  if (typeof slotId !== 'string') throw new RequestError(400, 'slotId must be a text value');
  try {
    const booking = await transaction(async (session) => {
      const slot = await slots.findOne({ _id: slotId }, { session });
      if (!slot) throw new RequestError(404, 'Slot not found');
      if (!hasEnoughNotice(slot)) {
        throw new RequestError(409, 'This slot starts in less than two hours');
      }

      const guide = await guides.findOne({ _id: slot.guideId }, { session });
      // The customer confirmed an amount, so never charge a different one.
      if (expectedPricePaise !== undefined && expectedPricePaise !== guide.pricePaise) {
        throw new RequestError(409, 'The price has changed. Check the new price and book again');
      }
      const row = {
        _id: randomUUID(),
        customerId,
        guideId: guide._id,
        slotId,
        status: 'booked',
        pricePaise: guide.pricePaise,
        createdAt: new Date(),
      };
      await bookings.insertOne(row, { session });
      const debit = await customers.updateOne(
        { _id: customerId, balancePaise: { $gte: row.pricePaise } },
        { $inc: { balancePaise: -row.pricePaise } },
        { session },
      );
      if (!debit.modifiedCount) throw new RequestError(402, 'Not enough wallet balance');
      await ledger.insertOne(
        { customerId, bookingId: row._id, type: 'booking', amountPaise: -row.pricePaise, createdAt: new Date() },
        { session },
      );
      return row;
    });
    return toResponse(booking);
  } catch (error) {
    if (error.code === 11000) throw new RequestError(409, 'This slot is already taken');
    throw error;
  }
}

export async function cancelBooking(customerId, bookingId) {
  const cancelled = await transaction(async (session) => {
    const booking = await bookings.findOne({ _id: bookingId, customerId }, { session });
    if (!booking) throw new RequestError(404, 'Booking not found');
    if (booking.status === 'cancelled') {
      throw new RequestError(409, 'This booking is already cancelled');
    }
    const slot = await slots.findOne({ _id: booking.slotId }, { session });
    if (statusOf(booking, slot) === 'completed') {
      throw new RequestError(409, 'Completed bookings cannot be cancelled');
    }
    if (!hasEnoughNotice(slot)) {
      throw new RequestError(409, 'Bookings cannot be cancelled within two hours of the start');
    }

    await bookings.updateOne({ _id: bookingId }, { $set: { status: 'cancelled' } }, { session });
    await customers.updateOne({ _id: customerId }, { $inc: { balancePaise: booking.pricePaise } }, { session });
    await ledger.insertOne(
      { customerId, bookingId, type: 'refund', amountPaise: booking.pricePaise, createdAt: new Date() },
      { session },
    );
    return { ...booking, status: 'cancelled' };
  });
  return toResponse(cancelled);
}

// The price paid stays with the booking, so a move never touches the wallet.
export async function rescheduleBooking(customerId, bookingId, slotId) {
  if (typeof slotId !== 'string') throw new RequestError(400, 'slotId must be a text value');
  try {
    const moved = await transaction(async (session) => {
      const booking = await bookings.findOne({ _id: bookingId, customerId }, { session });
      if (!booking) throw new RequestError(404, 'Booking not found');
      if (booking.status === 'cancelled') {
        throw new RequestError(409, 'Cancelled bookings cannot be moved');
      }
      // A repeated tap: the session is already there, so it does not use up another move.
      if (booking.slotId === slotId) return booking;

      const from = await slots.findOne({ _id: booking.slotId }, { session });
      if (statusOf(booking, from) === 'completed') {
        throw new RequestError(409, 'Completed bookings cannot be moved');
      }
      if (!hasEnoughNotice(from)) {
        throw new RequestError(409, 'Bookings cannot be moved within two hours of the start');
      }
      if ((booking.moves?.length ?? 0) >= MAX_MOVES) {
        throw new RequestError(409, `A booking can be moved ${MAX_MOVES} times only`);
      }
      const to = await slots.findOne({ _id: slotId }, { session });
      if (!to) throw new RequestError(404, 'Slot not found');
      if (to.guideId !== booking.guideId) {
        throw new RequestError(409, 'A booking can only be moved to a slot with the same guide');
      }
      if (!hasEnoughNotice(to)) {
        throw new RequestError(409, 'The new slot starts in less than two hours');
      }

      const move = { fromSlotId: from._id, fromStartsAt: from.startsAt, at: new Date() };
      await bookings.updateOne({ _id: bookingId }, { $set: { slotId }, $push: { moves: move } }, { session });
      return { ...booking, slotId, moves: [...(booking.moves ?? []), move] };
    });
    return toResponse(moved);
  } catch (error) {
    if (error.code === 11000) throw new RequestError(409, 'This slot is already taken');
    throw error;
  }
}
