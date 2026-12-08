/* global document */

(() => {
  const tab = document.querySelector('#lost-tab');
  const list = document.querySelector('#lost-list');
  const rows = list.querySelector('tbody');
  const empty = document.querySelector('#lost-empty');
  const loading = document.querySelector('#lost-loading');
  const listError = document.querySelector('#lost-error');
  const dateFormat = new Intl.DateTimeFormat('da-DK', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/Copenhagen',
  });
  const reasonTexts = { lost_by_borrower: 'Mistet af låner', not_found: 'Ikke fundet' };
  let loadingList = false;

  // The shelf is always written as "Hylde <code> – <genre>", as on the book page.
  function shelfText(shelf) {
    return shelf ? `Hylde ${shelf.code} – ${shelf.genre}` : 'Ingen hyldeplads registreret';
  }

  function bookCell({ title, author }) {
    const name = document.createElement('strong');
    name.textContent = title;
    const writer = document.createElement('span');
    writer.textContent = author;
    const cell = document.createElement('td');
    cell.append(name, ' ', writer);
    return cell;
  }

  // textContent is used everywhere so a title can never become HTML.
  function lostRow(book) {
    const row = document.createElement('tr');
    row.append(bookCell(book));
    row.insertCell().textContent = shelfText(book.shelf);
    const date = row.insertCell();
    if (book.lostAt) {
      const time = document.createElement('time');
      time.dateTime = book.lostAt;
      time.textContent = dateFormat.format(new Date(book.lostAt));
      date.append(time);
    } else {
      date.textContent = 'Ukendt';
    }
    row.insertCell().textContent = reasonTexts[book.reason] ?? 'Ukendt årsag';
    return row;
  }

  async function loadLostBooks() {
    if (loadingList) return;
    loadingList = true;
    loading.hidden = false;
    list.hidden = true;
    empty.hidden = true;
    listError.hidden = true;
    try {
      const response = await fetch('/api/admin/books/lost');
      if (!response.ok) throw new Error('Lost books unavailable');
      const books = await response.json();
      if (!Array.isArray(books)) throw new Error('Invalid lost book list');
      rows.replaceChildren(...books.map(lostRow));
      list.hidden = books.length === 0;
      empty.hidden = books.length !== 0;
    } catch {
      listError.hidden = false;
    } finally {
      loadingList = false;
      loading.hidden = true;
    }
  }

  tab.addEventListener('click', loadLostBooks);
})();
