/* global document */

const table = document.querySelector('#my-loans-table');
const summary = document.querySelector('#my-loans-summary');
const emptyMessage = document.querySelector('#my-loans-empty');
const errorMessage = document.querySelector('#my-loans-error');
const loginMessage = document.querySelector('#my-loans-login');

function textElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = text;
  return element;
}

function cell(...content) {
  const element = document.createElement('td');
  element.append(...content);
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

// The shelf is always written as "Hylde <code> – <genre>", as on the book page.
function shelfText(shelf) {
  return shelf ? `Hylde ${shelf.code} – ${shelf.genre}` : 'Ingen hyldeplads registreret';
}

function loanDate(loanedAt) {
  return new Date(loanedAt).toLocaleDateString('da-DK', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

// BRU-13: only the number of waiting members is shown, never who they are.
function waitingText(pingCount) {
  return pingCount === 1 ? '1 medlem venter' : `${pingCount} medlemmer venter`;
}

// textContent is used everywhere so a title or author can never become HTML.
function loanRow({ bookId, title, author, coverUrl, loanedAt, shelf, pingCount }) {
  const link = textElement('a', 'my-loan-title', title);
  link.href = `/book.html?id=${encodeURIComponent(bookId)}`;
  const text = document.createElement('div');
  text.append(link, ' ', textElement('span', 'my-loan-author', author));
  if (pingCount > 0) {
    text.append(' ', textElement('span', 'my-loan-waiting', waitingText(pingCount)));
  }
  const book = document.createElement('div');
  book.className = 'my-loan-book';
  book.append(coverElement(coverUrl), text);

  const row = document.createElement('tr');
  row.append(cell(book), cell(loanDate(loanedAt)), cell(shelfText(shelf)));
  return row;
}

function countText(count) {
  return count === 1 ? '1 aktivt lån' : `${count} aktive lån`;
}

// The name is only a greeting. If it cannot be read, the number of loans is shown alone.
async function memberName() {
  try {
    const response = await fetch('/api/auth/me');
    return response.ok ? ((await response.json())?.name ?? null) : null;
  } catch {
    return null;
  }
}

async function showSummary(count) {
  const name = await memberName();
  summary.textContent = name ? `${name} · ${countText(count)}` : countText(count);
  summary.hidden = false;
}

function showLoans(loans) {
  if (loans.length === 0) {
    emptyMessage.hidden = false;
    return;
  }
  table.querySelector('tbody').replaceChildren(...loans.map(loanRow));
  table.hidden = false;
}

// A failed request, an error answer and an answer that is not a list all count as failed.
async function getLoans() {
  try {
    const response = await fetch('/api/me/loans');
    if (response.status === 401) return { loggedOut: true };
    if (!response.ok) return { failed: true };
    const loans = await response.json();
    return Array.isArray(loans) ? { loans } : { failed: true };
  } catch {
    return { failed: true };
  }
}

async function showPage() {
  const { loans, loggedOut, failed } = await getLoans();
  if (loggedOut) {
    loginMessage.hidden = false;
  } else if (failed) {
    errorMessage.hidden = false;
  } else {
    showLoans(loans);
    await showSummary(loans.length);
  }
}

showPage();
