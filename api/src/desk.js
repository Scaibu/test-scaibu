import { RequestError, statusOf } from './bookings.js';
import { bookings, customers, guides, slots } from './db.js';

export async function getDesk(guideId) {
  const guide = await guides.findOne({ _id: guideId });
  if (!guide) throw new RequestError(404, 'Guide not found');

  const rows = await bookings.find({ guideId }).toArray();
  const sessions = await Promise.all(rows.map(async (booking) => {
    const customer = await customers.findOne({ _id: booking.customerId });
    const slot = await slots.findOne({ _id: booking.slotId });
    return {
      bookingId: booking._id,
      customerName: customer.name,
      slotId: slot._id,
      startsAt: slot.startsAt,
      status: statusOf(booking, slot),
      pricePaise: booking.pricePaise,
      previousStartsAt: booking.moves?.at(-1)?.fromStartsAt ?? null,
    };
  }));
  sessions.sort((a, b) => a.startsAt - b.startsAt);
  const expected = sessions.filter((session) => session.status === 'booked');
  return {
    guideId,
    name: guide.name,
    pricePaise: guide.pricePaise,
    expectedIncomePaise: expected.reduce((sum, session) => sum + session.pricePaise, 0),
    sessions,
  };
}

export async function setPrice(guideId, pricePaise) {
  if (!Number.isSafeInteger(pricePaise) || pricePaise <= 0) {
    throw new RequestError(400, 'Price must be a whole number of paise above zero');
  }
  const result = await guides.updateOne({ _id: guideId }, { $set: { pricePaise } });
  if (result.matchedCount === 0) throw new RequestError(404, 'Guide not found');
  return { guideId, pricePaise };
}
