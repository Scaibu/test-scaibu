import { bookings, customers, ledger, transaction } from './db.js';

// Runs on every start and only touches data that is still wrong, so it is safe to repeat.
// It only adds money or records. Taking money back is left to a person (see the warnings).
// shortcut: assumes no copy of the old API is still writing; stop old servers before starting this one.
export async function migrate() {
  // The price paid is the booking's wallet entry, not the guide's price today.
  for (const booking of await bookings.find({ pricePaise: { $exists: false } }).toArray()) {
    const charge = await ledger.findOne({ bookingId: booking._id, type: 'booking' });
    if (!charge) console.warn(`Repair: booking ${booking._id} has no wallet charge, price set to 0`);
    await bookings.updateOne({ _id: booking._id }, { $set: { pricePaise: charge ? -charge.amountPaise : 0 } });
  }

  // Cancelled bookings must not hold a slot. Create the new index before dropping the old one.
  await bookings.createIndex(
    { slotId: 1 },
    { name: 'active_slot', unique: true, partialFilterExpression: { status: { $in: ['booked', 'completed'] } } },
  );
  await bookings.dropIndex('slotId_1').catch((error) => {
    if (error.codeName !== 'IndexNotFound') throw error;
  });

  for (const { _id } of await ledger.find({ type: 'booking' }).toArray()) await settleCharge(_id);
  for (const { _id } of await customers.find().toArray()) await matchWallet(_id);
}

// A charge with no booking, or with a cancelled booking, must have been refunded in full.
function settleCharge(entryId) {
  return transaction(async (session) => {
    const charge = await ledger.findOne({ _id: entryId }, { session });
    const { bookingId, customerId } = charge;
    const booking = await bookings.findOne({ _id: bookingId }, { session });
    const refunds = await ledger.find({ bookingId, type: 'refund' }, { session }).toArray();
    const refunded = refunds.reduce((sum, entry) => sum + entry.amountPaise, 0);
    const owed = -charge.amountPaise - refunded;

    if (owed < 0) {
      console.warn(`Repair: booking ${bookingId} of ${customerId} was refunded ${-owed} paise too much. Not taken back.`);
    }
    // The old API could refund and then fail before marking the booking cancelled.
    if (booking?.status === 'booked' && refunded > 0) {
      await bookings.updateOne({ _id: bookingId }, { $set: { status: 'cancelled' } }, { session });
    } else if (booking && booking.status !== 'cancelled') {
      return;
    }
    if (owed <= 0) return;
    await ledger.insertOne({ customerId, bookingId, type: 'refund', amountPaise: owed, createdAt: new Date() }, { session });
    await customers.updateOne({ _id: customerId }, { $inc: { balancePaise: owed } }, { session });
    console.warn(`Repair: refunded ${owed} paise to ${customerId} for booking ${bookingId}`);
  });
}

// Make the balance equal the sum of the entries, always in the customer's favour.
function matchWallet(customerId) {
  return transaction(async (session) => {
    const customer = await customers.findOne({ _id: customerId }, { session });
    const entries = await ledger.find({ customerId }, { session }).toArray();
    const total = entries.reduce((sum, entry) => sum + entry.amountPaise, 0);
    const extra = customer.balancePaise - total;
    if (extra === 0) return;
    if (extra < 0) {
      await customers.updateOne({ _id: customerId }, { $set: { balancePaise: total } }, { session });
    } else {
      await ledger.insertOne({ customerId, type: 'adjustment', amountPaise: extra, createdAt: new Date() }, { session });
    }
    console.warn(`Repair: wallet of ${customerId} differed from its entries by ${extra} paise`);
  });
}
