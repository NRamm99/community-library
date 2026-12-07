/* global document */

// ADM-16: the admin looks up long loans that other members have pinged.
// The list is only loaded when the admin asks, and nothing is sent to the borrower.
(() => {
  const byId = (id) => document.getElementById(id);
  const form = byId('loan-follow-up-form');
  const daysInput = byId('loan-follow-up-days');
  const list = byId('loan-follow-up-list');
  const rows = list.querySelector('tbody');
  const empty = byId('loan-follow-up-empty');
  const loading = byId('loan-follow-up-loading');
  const errorMessage = byId('loan-follow-up-error');
  const endpoint = '/api/admin/loans/follow-up';
  // The limit lives in the input's max attribute, so the HTML and this script cannot disagree.
  const maxDays = Number(daysInput.max);
  const limitMessage = `Skriv et helt antal dage fra 1 til ${maxDays}.`;
  const dateFormat = new Intl.DateTimeFormat('da-DK', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/Copenhagen',
  });
  let currentRequest = 0;

  function textElement(tag, text) {
    const element = document.createElement(tag);
    element.textContent = text;
    return element;
  }

  function link(text, href, label) {
    const element = textElement('a', text);
    element.href = href;
    element.setAttribute('aria-label', label);
    return element;
  }

  // Everything is inserted as text, so a title or name can never become HTML.
  function bookCell(book) {
    const cell = document.createElement('td');
    cell.append(textElement('strong', book?.title ?? 'Ukendt bog'));
    if (book?.author) cell.append(textElement('span', book.author));
    return cell;
  }

  function borrowerCell(borrower) {
    const cell = document.createElement('td');
    if (!borrower) {
      cell.textContent = 'Ukendt låner';
      return cell;
    }
    const actions = document.createElement('span');
    actions.className = 'loan-follow-up-actions';
    actions.append(
      link('Kontakt', `mailto:${encodeURIComponent(borrower.email)}`, `Kontakt ${borrower.name}`),
      link(
        'Medlemsdetaljer',
        `#medlem/${encodeURIComponent(borrower.id)}`,
        `Medlemsdetaljer for ${borrower.name}`,
      ),
    );
    cell.append(textElement('strong', borrower.name), textElement('span', borrower.email), actions);
    return cell;
  }

  function loanRow(loan) {
    const row = document.createElement('tr');
    const date = document.createElement('time');
    date.dateTime = loan.loanedAt;
    date.textContent = dateFormat.format(new Date(loan.loanedAt));
    const dateCell = document.createElement('td');
    dateCell.append(date);
    row.append(
      bookCell(loan.book),
      dateCell,
      textElement('td', String(loan.days)),
      textElement('td', String(loan.pingCount)),
      borrowerCell(loan.borrower),
    );
    return row;
  }

  function showError(text) {
    errorMessage.textContent = text;
    errorMessage.hidden = false;
  }

  function readDays() {
    const value = daysInput.value.trim();
    const days = /^\d+$/.test(value) ? Number(value) : NaN;
    return days >= 1 && days <= maxDays ? days : null;
  }

  async function loadFollowUp(days) {
    const thisRequest = currentRequest;
    loading.hidden = false;
    try {
      const response = await fetch(`${endpoint}?minDays=${days}`);
      if (thisRequest !== currentRequest) return;
      if (response.status === 400) {
        showError(limitMessage);
        return;
      }
      if (!response.ok) throw new Error('Follow-up list unavailable');
      const loans = await response.json();
      if (!Array.isArray(loans)) throw new Error('Invalid follow-up list');
      if (thisRequest !== currentRequest) return;
      rows.replaceChildren(...loans.map(loanRow));
      list.hidden = loans.length === 0;
      empty.hidden = loans.length !== 0;
    } catch {
      if (thisRequest === currentRequest) showError('Kunne ikke hente lånene. Prøv igen.');
    } finally {
      if (thisRequest === currentRequest) loading.hidden = true;
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    // A new submit always makes any answer that is still on its way out of date.
    currentRequest += 1;
    list.hidden = true;
    empty.hidden = true;
    loading.hidden = true;
    errorMessage.hidden = true;
    const days = readDays();
    if (days === null) {
      showError(limitMessage);
      return;
    }
    loadFollowUp(days);
  });
})();
