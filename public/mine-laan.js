/* global document, window */

const table = document.querySelector('#my-loans-table');
const summary = document.querySelector('#my-loans-summary');
const emptyMessage = document.querySelector('#my-loans-empty');
const errorMessage = document.querySelector('#my-loans-error');
const loginMessage = document.querySelector('#my-loans-login');
const loanList = document.querySelector('#my-loans-list');
const returnHelp = document.querySelector('#return-loan-help');
const returnDialog = document.querySelector('#return-loan-dialog');
const returnForm = document.querySelector('#return-loan-form');
const returnError = document.querySelector('#return-loan-error');
const returnStatus = document.querySelector('#return-loan-status');
const normalPlacement = document.querySelector('#return-placement-shelf');
const unknownPlacement = document.querySelector('#return-placement-unknown');

let activeLoans = [];
let greetingName = null;
let selectedLoan = null;
let returnTrigger = null;
let returning = false;

const reportDialog = document.querySelector('#loan-report');
const reportBook = document.querySelector('#loan-report-book');
const reportForm = document.querySelector('#loan-report-form');
const reportFields = document.querySelector('#loan-report-fields');
const reportError = document.querySelector('#loan-report-error');
const reportSuccess = document.querySelector('#loan-report-success');
const reportSend = document.querySelector('#loan-report-send');
const reportCancel = document.querySelector('#loan-report-cancel');
const reportClose = document.querySelector('#loan-report-close');
let reportTrigger;
const lostConfirmation =
  'Er du sikker på, at du har mistet bogen? Lånet afsluttes, og det kan ikke fortrydes.';

function openReport(button, title) {
  reportTrigger = button;
  reportBook.textContent = title;
  reportForm.reset();
  reportForm.hidden = false;
  reportError.hidden = true;
  reportSuccess.hidden = true;
  reportClose.hidden = true;
  reportSend.disabled = true;
  reportDialog.showModal();
}

reportForm.addEventListener('change', () => {
  reportSend.disabled = !reportForm.elements.namedItem('type').value;
});

reportCancel.addEventListener('click', () => reportDialog.close());
reportClose.addEventListener('click', () => reportDialog.close());
reportDialog.addEventListener('cancel', (event) => {
  if (reportFields.disabled) event.preventDefault();
});
reportDialog.addEventListener('close', () => reportTrigger?.focus());

reportForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!reportDialog.open || reportForm.hidden || reportSend.disabled) return;

  const formData = new FormData(reportForm);
  const type = formData.get('type');
  const note = formData.get('note').trim();
  const lost = type === 'lost_by_borrower';
  if (lost && !window.confirm(lostConfirmation)) return;
  const body = JSON.stringify(note ? { type, note } : { type });
  reportFields.disabled = true;
  reportSend.disabled = true;
  reportCancel.disabled = true;
  reportError.hidden = true;

  try {
    const loanId = encodeURIComponent(reportTrigger.dataset.loanId);
    const response = await fetch(`/api/loans/${loanId}/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    });
    if (response.status !== 201) throw new Error('Report was not created');
    // A lost book is no longer an active loan, so it leaves the list at once.
    if (lost) {
      showLoans(activeLoans.filter(({ id }) => id !== reportTrigger.dataset.loanId));
      updateSummary();
    }
    reportForm.hidden = true;
    reportSuccess.hidden = false;
    reportClose.hidden = false;
    reportClose.focus();
  } catch {
    reportError.hidden = false;
  } finally {
    reportFields.disabled = false;
    reportCancel.disabled = false;
    reportSend.disabled = reportForm.hidden;
    if (!reportForm.hidden) reportSend.focus();
  }
});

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
function loanRow(loan) {
  const { id, bookId, title, author, coverUrl, loanedAt, shelf, pingCount } = loan;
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

  const reportButton = textElement('button', 'secondary-button', 'Meld problem');
  reportButton.type = 'button';
  reportButton.dataset.loanId = id;
  reportButton.setAttribute('aria-haspopup', 'dialog');
  reportButton.addEventListener('click', () => openReport(reportButton, title));

  const returnButton = textElement('button', 'primary-button', 'Aflever');
  returnButton.type = 'button';
  returnButton.setAttribute('aria-label', `Aflever ${title}`);
  returnButton.addEventListener('click', () => openReturnDialog(loan, returnButton));

  const actions = cell(returnButton, ' ', reportButton);
  actions.className = 'my-loans-actions';

  const row = document.createElement('tr');
  row.append(cell(book), cell(loanDate(loanedAt)), cell(shelfText(shelf)), actions);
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

function updateSummary() {
  const count = countText(activeLoans.length);
  summary.textContent = greetingName ? `${greetingName} · ${count}` : count;
  summary.hidden = false;
}

async function showSummary() {
  greetingName = await memberName();
  // Read the current count after the greeting arrives, including any completed returns.
  updateSummary();
}

function showLoans(loans) {
  activeLoans = loans;
  table.querySelector('tbody').replaceChildren(...loans.map(loanRow));
  table.hidden = loans.length === 0;
  loanList.hidden = loans.length === 0;
  returnHelp.hidden = loans.length === 0;
  emptyMessage.hidden = loans.length !== 0;
}

function openReturnDialog(loan, trigger) {
  if (returning || returnDialog.open) return;
  selectedLoan = loan;
  returnTrigger = trigger;
  returnForm.reset();
  returnError.hidden = true;
  returnStatus.hidden = true;
  document.querySelector('#return-loan-title').textContent = loan.title;
  document.querySelector('#return-loan-shelf').textContent = shelfText(loan.shelf);
  returnDialog.showModal();
  normalPlacement.focus();
}

function setReturning(value) {
  returning = value;
  returnForm.setAttribute('aria-busy', String(value));
  for (const control of returnForm.querySelectorAll('input, button')) control.disabled = value;
}

// Responses are not rendered, so errors cannot reveal another member's information.
async function sendReturn(loanId, unknown) {
  const options = { method: 'POST' };
  if (unknown) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify({ placement: 'unknown' });
  }
  try {
    const response = await fetch(`/api/loans/${encodeURIComponent(loanId)}/return`, options);
    if (response.status === 200) return null;
    if (response.status === 401) return 'Log ind igen for at aflevere bogen.';
    if (response.status === 403 || response.status === 404) return 'Lånet kan ikke afleveres her.';
    if (response.status === 409) return 'Lånet er allerede afsluttet.';
    if (response.status === 400) return 'Tjek afleveringsvalget og prøv igen.';
  } catch {
    // A failed request uses the same general message as an unexpected server answer.
  }
  return 'Kunne ikke aflevere bogen. Prøv igen.';
}

returnForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (returning || !selectedLoan) return;
  const loan = selectedLoan;
  const unknown = unknownPlacement.checked;
  returnError.hidden = true;
  setReturning(true);
  const error = await sendReturn(loan.id, unknown);
  setReturning(false);
  if (error) {
    returnError.textContent = error;
    returnError.hidden = false;
    returnError.focus();
    return;
  }
  showLoans(activeLoans.filter(({ id }) => id !== loan.id));
  updateSummary();
  returnStatus.textContent = unknown
    ? 'Bogen er afleveret og afventer hyldeplads.'
    : 'Bogen er afleveret.';
  returnStatus.hidden = false;
  returnDialog.close();
  returnStatus.focus();
});

document.querySelector('#return-loan-cancel').addEventListener('click', () => {
  if (!returning) returnDialog.close();
});

returnDialog.addEventListener('cancel', (event) => {
  if (returning) event.preventDefault();
});

returnDialog.addEventListener('close', () => {
  selectedLoan = null;
  const focusTarget = returnTrigger?.isConnected ? returnTrigger : returnStatus;
  returnTrigger = null;
  focusTarget.focus();
});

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
    await showSummary();
  }
}

showPage();
