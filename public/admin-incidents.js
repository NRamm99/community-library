/* global document */

(() => {
  const tab = document.querySelector('#incidents-tab');
  const typeSelect = document.querySelector('#incidents-type');
  const list = document.querySelector('#incidents-list');
  const rows = list.querySelector('tbody');
  const empty = document.querySelector('#incidents-empty');
  const loading = document.querySelector('#incidents-loading');
  const listError = document.querySelector('#incidents-error');
  const dateFormat = new Intl.DateTimeFormat('da-DK', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/Copenhagen',
  });
  const typeTexts = {
    lost_by_borrower: 'Mistet',
    damaged_by_borrower: 'Ødelagt af låner',
    damaged_at_loan: 'I stykker ved udlån',
    worn_out: 'Slidt',
  };
  // A slow older answer is ignored, so the list always matches the chosen type.
  let latestRequest = 0;

  function bookCell(book) {
    const cell = document.createElement('td');
    if (!book) {
      cell.textContent = 'Ukendt';
      return cell;
    }
    const name = document.createElement('strong');
    name.textContent = book.title;
    const writer = document.createElement('span');
    writer.textContent = book.author;
    cell.append(name, ' ', writer);
    return cell;
  }

  // textContent is used everywhere so a name, title or note can never become HTML.
  function incidentRow({ type, createdAt, note, member, book }) {
    const row = document.createElement('tr');
    row.insertCell().textContent = member?.name ?? 'Ukendt';
    row.append(bookCell(book));
    row.insertCell().textContent = typeTexts[type] ?? type;
    const date = row.insertCell();
    const time = document.createElement('time');
    time.dateTime = createdAt;
    time.textContent = dateFormat.format(new Date(createdAt));
    date.append(time);
    row.insertCell().textContent = note ?? '';
    return row;
  }

  async function loadIncidents() {
    const request = ++latestRequest;
    loading.hidden = false;
    list.hidden = true;
    empty.hidden = true;
    listError.hidden = true;
    const url = typeSelect.value
      ? `/api/admin/reports?type=${encodeURIComponent(typeSelect.value)}`
      : '/api/admin/reports';
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error('Incidents unavailable');
      const incidents = await response.json();
      if (!Array.isArray(incidents)) throw new Error('Invalid incident list');
      if (request !== latestRequest) return;
      rows.replaceChildren(...incidents.map(incidentRow));
      list.hidden = incidents.length === 0;
      empty.hidden = incidents.length !== 0;
    } catch {
      if (request === latestRequest) listError.hidden = false;
    } finally {
      if (request === latestRequest) loading.hidden = true;
    }
  }

  tab.addEventListener('click', loadIncidents);
  typeSelect.addEventListener('change', loadIncidents);
})();
