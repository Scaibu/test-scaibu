import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import { connect, customers, guides, ledger } from './db.js';
import { RequestError, cancelBooking, createBooking, listBookings, listSlots, rescheduleBooking } from './bookings.js';
import { getDesk, setPrice } from './desk.js';
import { migrate } from './migrate.js';

const app = express();
const webOrigins = (process.env.WEB_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173').split(',');
app.use(cors({ origin: webOrigins }));
app.use(express.json());

app.get('/guides', async (req, res) => {
  const rows = await guides.find().sort({ name: 1 }).toArray();
  res.json(rows.map(({ _id, ...guide }) => ({ id: _id, ...guide })));
});

app.get('/guides/:id/slots', async (req, res) => {
  res.json(await listSlots(req.params.id));
});

// The guide desk is a separate web page for guides. Real sign-in is out of scope.
app.use('/desk', express.static(fileURLToPath(new URL('../public', import.meta.url))));

app.get('/guides/:id/desk', async (req, res) => {
  res.json(await getDesk(req.params.id));
});

app.post('/guides/:id/price', async (req, res) => {
  res.json(await setPrice(req.params.id, req.body?.pricePaise));
});

// The demo app chooses a sample customer with this header. Real sign-in is out of scope.
app.use(async (req, res, next) => {
  const customer = await customers.findOne({ _id: req.get('x-customer-id') ?? '' });
  if (!customer) throw new RequestError(401, 'Unknown customer');
  req.customer = customer;
  next();
});

app.get('/me', (req, res) => {
  const { _id, name, balancePaise } = req.customer;
  res.json({ id: _id, name, balancePaise });
});

app.get('/ledger', async (req, res) => {
  const rows = await ledger.find({ customerId: req.customer._id }).sort({ createdAt: 1 }).toArray();
  res.json(rows.map(({ bookingId, type, amountPaise, createdAt }) => ({ bookingId, type, amountPaise, createdAt })));
});

app.get('/bookings', async (req, res) => {
  res.json(await listBookings(req.customer._id));
});

app.post('/bookings', async (req, res) => {
  res.status(201).json(await createBooking(req.customer._id, req.body?.slotId, req.body?.expectedPricePaise));
});

app.post('/bookings/:id/cancel', async (req, res) => {
  res.json(await cancelBooking(req.customer._id, req.params.id));
});

app.post('/bookings/:id/reschedule', async (req, res) => {
  res.json(await rescheduleBooking(req.customer._id, req.params.id, req.body?.slotId));
});

app.use((error, req, res, next) => {
  if (error instanceof RequestError) {
    return res.status(error.status).json({ message: error.message });
  }
  if (error.type === 'entity.parse.failed') {
    return res.status(400).json({ message: 'The request body is not valid JSON' });
  }
  console.error(error);
  res.status(500).json({ message: 'Something went wrong' });
});

await connect();
await migrate();
const port = Number(process.env.PORT ?? 8080);
const host = process.env.HOST ?? '127.0.0.1';
app.listen(port, host, () => console.log('API is ready on http://' + host + ':' + port));
