/* global document */

// Keep this page feature separate from the existing member-list script.
(() => {
  const tabs = [...document.querySelectorAll('.administration-tabs button')];
  const membersTab = document.querySelector('#members-tab');
  const booksTab = document.querySelector('#books-tab');
  const donationsTab = document.querySelector('#donations-tab');
  const loansTab = document.querySelector('#loans-tab');
  const lostTab = document.querySelector('#lost-tab');
  const incidentsTab = document.querySelector('#incidents-tab');
  const members = document.querySelector('.members');
  const memberDetails = document.querySelector('#member-details');
  const panel = document.querySelector('#admin-books');
  const donations = document.querySelector('#admin-donations');
  const loans = document.querySelector('#admin-loans');
  const lost = document.querySelector('#admin-lost');
  const incidents = document.querySelector('#admin-incidents');
  const table = document.querySelector('#books-table');
  const loadingMessage = document.querySelector('#books-loading');
  const loadError = document.querySelector('#books-error');
  const emptyMessage = document.querySelector('#books-empty');
  const savedMessage = document.querySelector('#books-saved');
  const form = document.querySelector('#book-edit-form');
  const editError = document.querySelector('#book-edit-error');
  const editableFields = [
    'title',
    'author',
    'genre',
    'type',
    'ageGroup',
    'publicationYear',
    'description',
    'coverUrl',
  ];
  const statusLabels = {
    available: 'Ledig',
    on_loan: 'Udlånt',
    needs_reshelving: 'Afventer hylde',
    reported_missing: 'Eftersøges',
    lost: 'Væk',
  };
  let books = [];
  let selectedBook = null;
  let loaded = false;
  let loading = false;
  let saving = false;
  let memberDetailsWereVisible = false;

  function cell(text) {
    const element = document.createElement('td');
    element.textContent = text;
    return element;
  }

  // Metadata is inserted as text so a book title can never become HTML.
  function bookRow(book) {
    const row = document.createElement('tr');
    const title = document.createElement('strong');
    title.textContent = book.title;
    const author = document.createElement('span');
    author.className = 'member-email';
    author.textContent = book.author;
    const identity = cell('');
    identity.append(title, author);
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'details-button';
    edit.textContent = 'Redigér';
    edit.setAttribute('aria-label', `Redigér ${book.title}`);
    edit.dataset.bookId = book.id;
    edit.disabled = saving;
    edit.addEventListener('click', () => openEditor(book));
    const action = cell('');
    action.append(edit);
    row.append(
      identity,
      cell(statusLabels[book.status] ?? book.status),
      cell(book.shelf ? `Hylde ${book.shelf.code} – ${book.shelf.genre}` : 'Ingen hylde'),
      action,
    );
    return row;
  }

  function renderBooks() {
    table.querySelector('tbody').replaceChildren(...books.map(bookRow));
    table.hidden = books.length === 0;
    emptyMessage.hidden = books.length !== 0;
  }

  async function loadBooks() {
    loading = true;
    loadingMessage.hidden = false;
    loadError.hidden = true;
    try {
      const response = await fetch('/api/admin/books');
      if (!response.ok) throw new Error('Book list unavailable');
      const result = await response.json();
      if (!Array.isArray(result)) throw new Error('Invalid book list');
      books = result;
      loaded = true;
      renderBooks();
    } catch {
      loadError.hidden = false;
    } finally {
      loading = false;
      loadingMessage.hidden = true;
    }
  }

  function showTab(tab) {
    if (!members.hidden) memberDetailsWereVisible = !memberDetails.hidden;
    for (const otherTab of tabs) {
      otherTab.setAttribute('aria-pressed', String(otherTab === tab));
    }
    members.hidden = tab !== membersTab;
    memberDetails.hidden = tab !== membersTab || !memberDetailsWereVisible;
    panel.hidden = tab !== booksTab;
    donations.hidden = tab !== donationsTab;
    loans.hidden = tab !== loansTab;
    lost.hidden = tab !== lostTab;
    incidents.hidden = tab !== incidentsTab;
    if (tab === booksTab && !loaded && !loading) loadBooks();
  }

  function openEditor(book) {
    if (saving) return;
    selectedBook = book;
    for (const field of editableFields) {
      form.elements.namedItem(field).value = book[field] ?? '';
    }
    editError.hidden = true;
    savedMessage.hidden = true;
    form.hidden = false;
    document.querySelector('#book-edit-heading').focus();
  }

  function closeEditor() {
    const id = selectedBook?.id;
    selectedBook = null;
    form.hidden = true;
    editError.hidden = true;
    [...table.querySelectorAll('button')].find((button) => button.dataset.bookId === id)?.focus();
  }

  function readChanges() {
    const fields = {};
    for (const name of editableFields) {
      let value = form.elements.namedItem(name).value.trim();
      if (name === 'publicationYear') value = value === '' ? null : Number(value);
      if (name === 'description' && value === '') value = null;
      // The API can replace a cover but not remove it, so an empty field means "unchanged".
      if (name === 'coverUrl' && value === '') continue;
      if (value !== (selectedBook[name] ?? null)) fields[name] = value;
    }
    return fields;
  }

  function validationMessage() {
    for (const [name, label] of [
      ['title', 'titel'],
      ['author', 'forfatter'],
    ]) {
      const value = form.elements.namedItem(name).value.trim();
      if (!value) return `Udfyld ${label}.`;
      if (value.length > 200) return `${label} må højst være 200 tegn.`;
    }
    for (const [name, label] of [
      ['genre', 'genre'],
      ['type', 'bogtype'],
      ['ageGroup', 'aldersgruppe'],
    ]) {
      if (!form.elements.namedItem(name).value) return `Vælg ${label}.`;
    }
    const year = form.elements.namedItem('publicationYear').value;
    if (
      year !== '' &&
      (!Number.isInteger(Number(year)) ||
        Number(year) < 1 ||
        Number(year) > new Date().getFullYear())
    ) {
      return 'Skriv et helt årstal, der ikke ligger i fremtiden.';
    }
    const cover = form.elements.namedItem('coverUrl').value.trim();
    if (cover !== '' && (!URL.canParse(cover) || new URL(cover).protocol !== 'https:')) {
      return 'Forside-URL skal være en adresse, der starter med https://.';
    }
    if (cover.length > 500) return 'Forside-URL må højst være 500 tegn.';
    if (form.elements.namedItem('description').value.trim().length > 2000) {
      return 'Beskrivelsen må højst være 2000 tegn.';
    }
    return null;
  }

  function setSaving(value) {
    saving = value;
    form.setAttribute('aria-busy', String(value));
    for (const control of form.querySelectorAll('input, select, textarea, button')) {
      control.disabled = value;
    }
    for (const edit of table.querySelectorAll('button')) edit.disabled = value;
  }

  function saveErrorText(status) {
    if (status === 400) return 'Tjek oplysningerne og prøv igen.';
    if (status === 401) return 'Log ind igen for at gemme ændringerne.';
    if (status === 403) return 'Du skal være administrator for at redigere bøger.';
    if (status === 404) return 'Bogen findes ikke længere. Dine ændringer er ikke gemt.';
    return 'Kunne ikke gemme bogen. Prøv igen senere.';
  }

  async function saveBook(event) {
    event.preventDefault();
    if (saving || !selectedBook) return;
    editError.hidden = true;
    savedMessage.hidden = true;
    const error = validationMessage();
    if (error) {
      editError.textContent = error;
      editError.hidden = false;
      return;
    }
    const changes = readChanges();
    if (Object.keys(changes).length === 0) {
      savedMessage.textContent = 'Ingen ændringer at gemme.';
      savedMessage.hidden = false;
      return;
    }

    setSaving(true);
    try {
      const response = await fetch(`/api/admin/books/${encodeURIComponent(selectedBook.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(changes),
      });
      if (!response.ok) {
        editError.textContent = saveErrorText(response.status);
        editError.hidden = false;
        return;
      }
      const updatedBook = await response.json();
      books = books.map((book) => (book.id === selectedBook.id ? updatedBook : book));
      setSaving(false);
      renderBooks();
      closeEditor();
      savedMessage.textContent = 'Bogens oplysninger er gemt.';
      savedMessage.hidden = false;
    } catch {
      editError.textContent = 'Kunne ikke gemme bogen. Prøv igen senere.';
      editError.hidden = false;
    } finally {
      setSaving(false);
    }
  }

  for (const tab of tabs) tab.addEventListener('click', () => showTab(tab));
  form.addEventListener('submit', saveBook);
  document.querySelector('#book-edit-cancel').addEventListener('click', closeEditor);
})();
