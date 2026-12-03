/* global document */

const statusTexts = { available: 'Ledig', on_loan: 'Udlånt', needs_reshelving: 'Afventer hylde' };

const list = document.querySelector('#book-list');
const emptyMessage = document.querySelector('#catalog-empty');
const errorMessage = document.querySelector('#catalog-error');

// The API sends the same status to everyone. Only the wording depends on the role.
function statusText({ status, shelf }, role) {
  if (status === 'reported_missing') {
    return role === 'volunteer' || role === 'admin' ? 'Eftersøges' : 'Ikke tilgængelig';
  }
  const text = statusTexts[status] ?? 'Ikke tilgængelig';
  return status === 'available' && shelf ? `${text} · Hylde ${shelf.code}` : text;
}

function textElement(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

function coverElement(coverUrl) {
  const cover = document.createElement('div');
  cover.className = 'book-cover';
  if (coverUrl) {
    const image = document.createElement('img');
    image.src = coverUrl;
    image.alt = '';
    cover.append(image);
  }
  return cover;
}

// textContent is used everywhere so a title or author can never become HTML.
function bookCard(book, role) {
  const card = document.createElement('li');
  const status = textElement('p', 'book-status', statusText(book, role));
  status.dataset.status = book.status;
  card.append(
    coverElement(book.coverUrl),
    textElement('h3', 'book-title', book.title),
    textElement('p', 'book-author', book.author),
    status,
  );
  return card;
}

async function getBooks() {
  try {
    const response = await fetch('/api/books');
    if (!response.ok) return null;
    const books = await response.json();
    return Array.isArray(books) ? books : null;
  } catch {
    return null;
  }
}

// A member whose role cannot be read gets the member wording.
async function getRole() {
  try {
    const response = await fetch('/api/auth/me');
    return response.ok ? (await response.json())?.role : 'user';
  } catch {
    return 'user';
  }
}

async function showCatalog() {
  const [books, role] = await Promise.all([getBooks(), getRole()]);

  if (books === null) {
    errorMessage.hidden = false;
  } else if (books.length === 0) {
    emptyMessage.hidden = false;
  } else {
    list.replaceChildren(...books.map((book) => bookCard(book, role)));
    list.hidden = false;
  }
}

showCatalog();
