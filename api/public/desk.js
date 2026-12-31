const guideSelect = document.getElementById('guide');
const priceInput = document.getElementById('price');

async function loadDesk() {
  const response = await fetch('/guides/' + guideSelect.value + '/desk');
  const desk = await response.json();
  document.getElementById('income').textContent = desk.expectedIncomePaise;
  priceInput.value = desk.pricePaise / 100;

  const table = document.getElementById('sessions');
  table.replaceChildren();
  for (const session of desk.sessions) {
    const row = table.insertRow();
    for (const value of [session.customerName, session.startsAt, session.pricePaise, session.status]) {
      row.insertCell().textContent = value;
    }
  }
}

async function savePrice() {
  const response = await fetch('/guides/' + guideSelect.value + '/price', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pricePaise: Math.round(Number(priceInput.value) * 100) }),
  });
  alert(response.ok ? 'Done' : (await response.json()).message);
  await loadDesk();
}

guideSelect.addEventListener('change', loadDesk);
document.getElementById('save').addEventListener('click', savePrice);
loadDesk();
