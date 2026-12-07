/* global document, window */

const statusTexts = { available: 'Ledig', on_loan: 'Udlånt', needs_reshelving: 'Afventer hylde' };
// The shelf is only shown while the book can be expected to stand there.
const statusesWithShelf = ['available', 'on_loan'];
const filterNames = ['genre', 'ageGroup', 'bookType', 'status'];
const apiParams = ['q', ...filterNames];

const list = document.querySelector('#book-list');
const emptyMessage = document.querySelector('#catalog-empty');
const noMatchMessage = document.querySelector('#catalog-no-match');
const errorMessage = document.querySelector('#catalog-error');
const loginMessage = document.querySelector('#catalog-login');
const filterForm = document.querySelector('#filter-form');
const missingOption = document.querySelector('#filter-missing');

// Tests replace window.navigateTo because jsdom cannot navigate.
function goTo(url) {
  (window.navigateTo ?? ((target) => window.location.assign(target)))(url);
}

// Only the search text and the four filters go to the API. The server checks their values.
function filtersFromUrl() {
  const pageParams = new URLSearchParams(window.location.search);
  const filters = new URLSearchParams();
  for (const name of apiParams) {
    if (pageParams.get(name)) filters.set(name, pageParams.get(name));
  }
  return filters;
}

// The header search form only has the search box, so the chosen filters are added as
// hidden fields. That way a new search keeps them.
function keepFiltersInSearch(filters) {
  const searchForm = document.querySelector('.site-search');
  for (const name of filterNames) {
    if (!filters.has(name)) continue;
    const field = document.createElement('input');
    field.type = 'hidden';
    field.name = name;
    field.value = filters.get(name);
    searchForm.append(field);
  }
}

function selectFilters(filters) {
  for (const [name, value] of filters) {
    const radios = [...filterForm.querySelectorAll(`input[name="${name}"]`)];
    const selected = radios.find((radio) => radio.value === value);
    if (selected) selected.checked = true;
  }
}

// A toggle button in each legend shows or hides that group's options.
for (const toggle of filterForm.querySelectorAll('.filter-toggle')) {
  toggle.addEventListener('click', () => {
    const expanded = toggle.getAttribute('aria-expanded') === 'true';
    toggle.setAttribute('aria-expanded', String(!expanded));
    toggle.closest('fieldset').querySelector('.filter-options').hidden = expanded;
  });
}

filterForm.addEventListener('change', ({ target }) => {
  const params = new URLSearchParams(window.location.search);
  if (target.value) {
    params.set(target.name, target.value);
  } else {
    params.delete(target.name);
  }
  const query = params.toString();
  goTo(query ? `/?${query}` : '/');
});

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

// The title links to the page of the book.
function bookTitle({ id, title }) {
  const heading = document.createElement('h3');
  heading.className = 'book-title';
  const link = document.createElement('a');
  link.href = `/book.html?id=${encodeURIComponent(id)}`;
  link.textContent = title;
  heading.append(link);
  return heading;
}

// textContent is used everywhere so a title or author can never become HTML.
function bookCard(book, role) {
  const card = document.createElement('li');
  const status = textElement('p', 'book-status', statusText(book.status, role));
  status.dataset.status = book.status;
  card.append(
    coverElement(book.coverUrl),
    bookTitle(book),
    textElement('p', 'book-author', book.author),
    status,
  );
  if (statusesWithShelf.includes(book.status)) {
    card.append(textElement('p', 'book-shelf', shelfText(book.shelf)));
  }
  return card;
}

async function getBooks(filters) {
  const query = filters.toString();
  try {
    const response = await fetch(query ? `/api/books?${query}` : '/api/books');
    if (response.status === 401) return 'login-required';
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
  const filters = filtersFromUrl();
  selectFilters(filters);
  keepFiltersInSearch(filters);
  const [books, role] = await Promise.all([getBooks(filters), getRole()]);
  missingOption.hidden = role !== 'volunteer' && role !== 'admin';

  if (books === 'login-required') {
    loginMessage.hidden = false;
  } else if (books === null) {
    errorMessage.hidden = false;
  } else if (books.length === 0) {
    (filters.size > 0 ? noMatchMessage : emptyMessage).hidden = false;
  } else {
    list.replaceChildren(...books.map((book) => bookCard(book, role)));
    list.hidden = false;
  }
}

showCatalog();
