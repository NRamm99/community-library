/* global document */

(() => {
  const byId = (id) => document.getElementById(id);
  const tab = byId('loans-tab');
  const panel = byId('admin-loans');
  const list = byId('loans-list');
  const rows = list.querySelector('tbody');
  const empty = byId('loans-empty');
  const loading = byId('loans-loading');
  const listError = byId('loans-error');
  const details = byId('loan-details');
  const detailsLoading = byId('loan-details-loading');
  const detailsError = byId('loan-details-error');
  const endpoint = '/api/admin/loans';
  const dateFormat = new Intl.DateTimeFormat('da-DK', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/Copenhagen',
  });
  const millisecondsPerDay = 24 * 60 * 60 * 1000;
  let loadingList = false;
  let detailRequest = 0;

  function showDate(element, isoDate) {
    element.dateTime = isoDate;
    element.textContent = dateFormat.format(new Date(isoDate));
  }

  function loanDuration({ loanedAt, returnedAt }) {
    const end = returnedAt ? Date.parse(returnedAt) : Date.now();
    const days = Math.floor((end - Date.parse(loanedAt)) / millisecondsPerDay);
    return days > 0 ? `${days} døgn` : 'Under ét døgn';
  }

  function renderDetails(loan) {
    byId('loan-title').textContent = loan.book?.title ?? 'Ukendt bog';
    const author = byId('loan-author');
    author.textContent = loan.book?.author ?? '';
    author.hidden = !loan.book?.author;
    byId('loan-borrower').textContent = loan.borrower?.name ?? 'Ukendt låner';
    showDate(byId('loan-date'), loan.loanedAt);
    byId('loan-duration').textContent = loanDuration(loan);
    byId('loan-returned').hidden = !loan.returnedAt;
    if (loan.returnedAt) showDate(byId('loan-return-date'), loan.returnedAt);
    details.hidden = false;
  }

  async function showDetails(id, button) {
    const currentRequest = ++detailRequest;
    for (const choice of rows.querySelectorAll('button')) {
      choice.setAttribute('aria-pressed', String(choice === button));
    }
    details.hidden = true;
    detailsError.hidden = true;
    detailsLoading.hidden = false;
    try {
      const response = await fetch(`${endpoint}/${encodeURIComponent(id)}`);
      if (!response.ok) throw new Error('Loan unavailable');
      const loan = await response.json();
      if (currentRequest === detailRequest) renderDetails(loan);
    } catch {
      if (currentRequest === detailRequest) detailsError.hidden = false;
    } finally {
      if (currentRequest === detailRequest) detailsLoading.hidden = true;
    }
  }

  function loanRow(loan) {
    const row = document.createElement('tr');
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-pressed', 'false');
    const title = document.createElement('strong');
    title.textContent = loan.book?.title ?? 'Ukendt bog';
    button.append(title);
    if (loan.book?.author) {
      const author = document.createElement('span');
      author.textContent = loan.book.author;
      button.append(author);
    }
    button.addEventListener('click', () => showDetails(loan.id, button));
    row.insertCell().append(button);
    row.insertCell().textContent = loan.borrower?.name ?? 'Ukendt låner';
    const date = document.createElement('time');
    showDate(date, loan.loanedAt);
    row.insertCell().append(date);
    row.insertCell().textContent = loanDuration(loan);
    return row;
  }

  async function loadLoans() {
    if (loadingList) return;
    loadingList = true;
    detailRequest += 1;
    loading.hidden = false;
    list.hidden = true;
    empty.hidden = true;
    listError.hidden = true;
    details.hidden = true;
    detailsLoading.hidden = true;
    detailsError.hidden = true;
    try {
      const response = await fetch(endpoint);
      if (!response.ok) throw new Error('Loan list unavailable');
      const loans = await response.json();
      if (!Array.isArray(loans)) throw new Error('Invalid loan list');
      rows.replaceChildren(...loans.map(loanRow));
      list.hidden = loans.length === 0;
      empty.hidden = loans.length !== 0;
      if (!panel.hidden) rows.querySelector('button')?.click();
    } catch {
      listError.hidden = false;
    } finally {
      loadingList = false;
      loading.hidden = true;
    }
  }

  tab.addEventListener('click', loadLoans);
})();
