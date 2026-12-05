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
const pingDateFormat = new Intl.DateTimeFormat('da-DK', {
  day: 'numeric',
  month: 'long',
  timeZone: 'Europe/Copenhagen',
});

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
function statusText({ status, canPing, pingAvailableFrom }, role) {
  if (status === 'reported_missing') {
    return role === 'volunteer' || role === 'admin' ? 'Eftersøges' : 'Ikke tilgængelig';
  }
  if (status === 'on_loan' && canPing === false) {
    const pingDate = Date.parse(pingAvailableFrom);
    if (Number.isFinite(pingDate)) {
      return `Nyligt udlånt – du kan pinge låneren fra ${pingDateFormat.format(pingDate)}`;
    }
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
  box.append(textElement('h3', 'book-status', statusText(book, role)));
  if (statusesWithShelf.includes(book.status)) {
    box.append(textElement('p', 'book-shelf', shelfText(book.shelf)));
  }
  if (book.status === 'available') box.append(...borrowControls(book, role, box));
  if (book.status === 'on_loan' && book.canPing === true) {
    box.append(...pingControls(book));
  }
  return box;
}

function pingControls(book) {
  const guidance = textElement(
    'p',
    'ping-guidance',
    'Giv låneren anonymt besked om, at du gerne vil læse bogen.',
  );
  const button = textElement('button', 'ping-button', 'Ping låneren');
  button.type = 'button';
  const errorMessage = textElement('p', 'ping-error', '');
  errorMessage.setAttribute('role', 'alert');
  errorMessage.hidden = true;
  const confirmation = textElement('p', 'ping-confirmation', '');
  confirmation.setAttribute('role', 'status');
  confirmation.setAttribute('aria-live', 'polite');

  button.addEventListener('click', async () => {
    if (button.disabled) return;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    errorMessage.hidden = true;
    const error = await sendPing(book.id);
    button.setAttribute('aria-busy', 'false');
    if (!error) {
      confirmation.textContent = 'Dit anonyme ping er sendt.';
      return;
    }
    errorMessage.textContent = error;
    errorMessage.hidden = false;
    button.disabled = false;
  });
  return [guidance, button, errorMessage, confirmation];
}

// Only the status is read, so server responses can never expose a borrower's identity here.
async function sendPing(bookId) {
  try {
    const response = await fetch(`/api/books/${encodeURIComponent(bookId)}/pings`, {
      method: 'POST',
    });
    if (response.status === 201 || response.status === 200) return null;
    if (response.status === 401) return 'Log ind igen for at sende et anonymt ping.';
    if (response.status === 409) return 'Kan ikke sende et ping til denne bog lige nu.';
  } catch {
    // A failed request gets the same general text as an unexpected server answer.
  }
  return 'Kunne ikke sende dit ping. Prøv igen senere.';
}

function borrowControls(book, role, box) {
  const button = textElement('button', 'borrow-button', 'Lån bogen');
  button.type = 'button';
  const message = textElement('p', 'borrow-error', '');
  message.setAttribute('role', 'alert');
  message.hidden = true;

  button.addEventListener('click', async () => {
    button.disabled = true;
    message.hidden = true;
    const error = await borrowBook(book.id);
    if (!error) return showBorrowed(book, role, box);
    message.textContent = error;
    message.hidden = false;
    button.disabled = false;
  });
  return [button, message];
}

// Returns an error text for the member, or null when the book was borrowed.
async function borrowBook(bookId) {
  try {
    const response = await fetch(`/api/books/${encodeURIComponent(bookId)}/loans`, {
      method: 'POST',
    });
    if (response.ok) return null;
    if (response.status === 409) return 'Bogen er ikke ledig længere.';
  } catch {
    // A failed request gets the same general text as a server error.
  }
  return 'Kunne ikke låne bogen. Prøv igen senere.';
}

async function showBorrowed(book, role, box) {
  const loanedBox = statusBox({ ...book, status: 'on_loan' }, role);
  const confirmation = textElement('p', 'borrow-confirmation', 'Du har lånt bogen.');
  confirmation.setAttribute('role', 'status');
  loanedBox.append(confirmation);
  box.replaceWith(loanedBox);

  const refreshedBook = (await getBook(book.id))?.book;
  if (refreshedBook?.status !== 'on_loan') return;
  const refreshedBox = statusBox(refreshedBook, role);
  refreshedBox.append(confirmation);
  loanedBox.replaceWith(refreshedBox);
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
