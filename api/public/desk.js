const $ = (id) => document.getElementById(id);
const guideSelect = $('guide');
const priceInput = $('price');
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const time = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
const rupees = (paise) => money.format(paise / 100);
const ist = (value) => time.format(new Date(value)) + ' IST';

let latest = 0;

async function loadDesk() {
  const request = ++latest;
  try {
    const response = await fetch('/guides/' + guideSelect.value + '/desk');
    if (!response.ok) throw new Error();
    const desk = await response.json();
    // A newer request, for example for another guide, has replaced this one.
    if (request !== latest) return;
    render(desk);
    $('state').textContent = '';
    $('retry').hidden = true;
    $('content').hidden = false;
  } catch {
    if (request !== latest) return;
    $('state').textContent = 'Could not load sessions. The list may be out of date.';
    $('retry').hidden = false;
  }
}

function render(desk) {
  $('income').textContent = rupees(desk.expectedIncomePaise);
  // Do not overwrite a price the guide is typing.
  if (document.activeElement !== priceInput) priceInput.value = desk.pricePaise / 100;

  for (const status of ['booked', 'completed', 'cancelled']) {
    const rows = desk.sessions.filter((session) => session.status === status);
    if (status !== 'booked') rows.reverse();
    $(status).replaceChildren(...rows.map(sessionItem));
    if (!rows.length) $(status).append(item(['No sessions']));
  }
}

function sessionItem(session) {
  const lines = [ist(session.startsAt), session.customerName + ' · ' + rupees(session.pricePaise)];
  if (session.previousStartsAt) lines.push('Moved from ' + ist(session.previousStartsAt));
  return item(lines);
}

function item(lines) {
  const li = document.createElement('li');
  for (const line of lines) li.appendChild(document.createElement('div')).textContent = line;
  return li;
}

async function savePrice(event) {
  event.preventDefault();
  const text = priceInput.value.trim();
  const pricePaise = Math.round(Number(text) * 100);
  const message = $('priceMessage');
  if (!/^\d+(\.\d{1,2})?$/.test(text) || pricePaise <= 0) {
    message.textContent = 'Enter a price in rupees, for example 499.';
    return;
  }
  if (!confirm('Change the price to ' + rupees(pricePaise) + ' for new bookings?')) return;
  try {
    const response = await fetch('/guides/' + guideSelect.value + '/price', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pricePaise }),
    });
    message.textContent = response.ok ? 'Price saved.' : (await response.json()).message;
  } catch {
    message.textContent = 'No reply from the server. Check the price before trying again.';
  }
  priceInput.blur();
  await loadDesk();
}

guideSelect.addEventListener('change', () => {
  $('content').hidden = true;
  $('priceMessage').textContent = '';
  $('state').textContent = 'Loading...';
  loadDesk();
});
$('retry').addEventListener('click', loadDesk);
$('priceForm').addEventListener('submit', savePrice);
setInterval(loadDesk, 30000);
loadDesk();
