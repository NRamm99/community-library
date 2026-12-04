/* global document, window */

const statusTexts = {
  available: 'Ledig',
  on_loan: 'Udlånt lige nu',
  needs_reshelving: 'Afventer hylde',
  lost: 'Væk',
};
const typeTexts = { fiction: 'Fiktion', nonfiction: 'Fakta' };
// The shelf is only shown while the book can be expected to stand there.
const statusesWithShelf = ['available', 'on_loan'];

const article = document.querySelector('#book');
const errorMessage = document.querySelector('#book-error');
const notFoundMessage = document.querySelector('#book-not-found');

function textElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = text;
  return element;
}

// The API sends the same status to everyone. Only the wording depends on the role.
function statusText(status, role) {
  if (status === 'reported_missing') {
    return role === 'volunteer' || role === 'admin' ? 'Eftersøges' : 'Ikke tilgængelig';
  }
  return statusTexts[status] ?? 'Ikke tilgængelig';
}

function shelfText(shelf) {
  return shelf ? `Hylde ${shelf.code} – ${shelf.genre}` : 'Ingen hyldeplads registreret';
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

function statusBox(book, role) {
  const box = document.createElement('section');
  box.className = 'book-status-box';
  box.append(textElement('h3', 'book-status', statusText(book.status, role)));
  if (statusesWithShelf.includes(book.status)) {
    box.append(textElement('p', 'book-shelf', shelfText(book.shelf)));
  }
  return box;
}

function factsTable(book) {
  const facts = document.createElement('dl');
  facts.className = 'book-facts';
  const rows = [
    ['Genre og type', `${book.genre} · ${typeTexts[book.type] ?? book.type}`],
    ['Aldersgruppe', book.ageGroup],
  ];
  for (const [label, value] of rows) {
    const row = document.createElement('div');
    row.append(textElement('dt', '', label), textElement('dd', '', value));
    facts.append(row);
  }
  return facts;
}

// textContent is used everywhere so a title or a description can never become HTML.
function showBook(book, role) {
  const byline = book.publicationYear ? `${book.author} · ${book.publicationYear}` : book.author;
  const details = document.createElement('div');
  details.append(
    textElement('h2', 'book-title', book.title),
    textElement('p', 'book-byline', byline),
    statusBox(book, role),
  );
  if (book.description) details.append(textElement('p', 'book-description', book.description));
  details.append(factsTable(book));

  article.replaceChildren(coverElement(book.coverUrl), details);
  article.hidden = false;
}

async function getBook(bookId) {
  try {
    const response = await fetch(`/api/books/${encodeURIComponent(bookId)}`);
    if (response.status === 404) return { notFound: true };
    if (!response.ok) return null;
    return { book: await response.json() };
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

async function showPage() {
  const bookId = new URLSearchParams(window.location.search).get('id');
  if (!bookId) {
    notFoundMessage.hidden = false;
    return;
  }

  const [result, role] = await Promise.all([getBook(bookId), getRole()]);
  if (result === null) {
    errorMessage.hidden = false;
  } else if (result.notFound) {
    notFoundMessage.hidden = false;
  } else {
    showBook(result.book, role);
  }
}

showPage();
