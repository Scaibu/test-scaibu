import { RequestError } from './bookings.js';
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
      status: booking.status,
      pricePaise: guide.pricePaise,
    };
  }));
  const expected = sessions.filter((session) => session.status !== 'completed');
  return {
    guideId,
    name: guide.name,
    pricePaise: guide.pricePaise,
    expectedIncomePaise: expected.reduce((sum, session) => sum + session.pricePaise, 0),
    sessions,
  };
}

export async function setPrice(guideId, pricePaise) {
  const result = await guides.updateOne({ _id: guideId }, { $set: { pricePaise } });
  if (result.matchedCount === 0) throw new RequestError(404, 'Guide not found');
  return { guideId, pricePaise };
}
