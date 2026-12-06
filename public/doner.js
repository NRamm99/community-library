/* global document */

const generalError = 'Kunne ikke sende donationen. Prøv igen senere.';
const yearError = 'Skriv et helt årstal, der ikke ligger i fremtiden.';
const coverError = 'Skriv en webadresse, der starter med http:// eller https://.';
const queryError = 'Skriv mellem 2 og 100 tegn.';
const lookupUnavailable =
  'Søgningen er midlertidigt utilgængelig. Prøv igen, eller tilføj bogen manuelt.';

const form = document.querySelector('#donation-form');
const addButton = document.querySelector('#donation-add');
const sentMessage = document.querySelector('#donation-sent');
const formError = document.querySelector('#donation-error');
const coverOptions = document.querySelector('#donation-cover-options');
const submitButton = form.querySelector('button[type="submit"]');
const searchForm = document.querySelector('#donation-search');
const searchInput = searchForm.elements.namedItem('q');
const searchStatus = document.querySelector('#donation-search-status');
const searchError = document.querySelector('#donation-search-error');
const results = document.querySelector('#donation-results');
const resultTemplate = document.querySelector('#donation-result-template');
let currentLookup;

// The text shown under a required field when it is empty.
const requiredFields = {
  title: 'Udfyld titel.',
  author: 'Udfyld forfatter.',
  genre: 'Vælg en genre.',
  ageGroup: 'Vælg en aldersgruppe.',
  type: 'Vælg en bogtype.',
};

function field(name) {
  return form.elements.namedItem(name);
}

function errorElementOf(input) {
  return document.getElementById(`${input.id}-error`);
}

function markField(input, message) {
  const error = errorElementOf(input);
  error.textContent = message;
  error.hidden = false;
  input.setAttribute('aria-invalid', 'true');
  input.setAttribute('aria-describedby', error.id);
}

function clearField(input) {
  const error = errorElementOf(input);
  if (!error) return;
  error.textContent = '';
  error.hidden = true;
  input.removeAttribute('aria-invalid');
  input.removeAttribute('aria-describedby');
}

function showFormError(message) {
  formError.textContent = message;
  formError.hidden = false;
  submitButton.disabled = false;
}

function openDonationForm(values = {}) {
  if (submitButton.disabled) return;
  form.reset();
  for (const input of form.elements) clearField(input);
  formError.hidden = true;
  sentMessage.hidden = true;
  for (const [name, value] of Object.entries(values)) {
    if (field(name) && value !== null && value !== undefined) field(name).value = value;
  }
  coverOptions.open = Boolean(field('coverUrl').value);
  form.hidden = false;
  field('title').focus();
}

function readYear() {
  const text = field('publicationYear').value.trim();
  if (text === '') return null;
  const year = Number(text);
  const isValid = Number.isInteger(year) && year >= 1 && year <= new Date().getFullYear();
  return isValid ? year : undefined;
}

function readCoverUrl() {
  const text = field('coverUrl').value.trim();
  if (text === '') return null;
  return /^https?:\/\/\S+$/i.test(text) ? text : undefined;
}

// Marks every field that must be fixed and returns the donation, or null if a field is wrong.
function readDonation() {
  const donation = {};
  let isValid = true;
  for (const [name, message] of Object.entries(requiredFields)) {
    const value = field(name).value.trim();
    clearField(field(name));
    if (!value) {
      markField(field(name), message);
      isValid = false;
    }
    donation[name] = value;
  }

  donation.publicationYear = readYear();
  clearField(field('publicationYear'));
  if (donation.publicationYear === undefined) {
    markField(field('publicationYear'), yearError);
    isValid = false;
  }
  donation.description = field('description').value.trim() || null;
  donation.coverUrl = readCoverUrl();
  clearField(field('coverUrl'));
  if (donation.coverUrl === undefined) {
    coverOptions.open = true;
    markField(field('coverUrl'), coverError);
    isValid = false;
  }
  return isValid ? donation : null;
}

function errorText(status) {
  if (status === 400) return 'Tjek oplysningerne og prøv igen.';
  if (status === 401) return 'Du skal være logget ind for at donere en bog.';
  return generalError;
}

async function sendDonation(donation) {
  submitButton.disabled = true;
  try {
    const response = await fetch('/api/donations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(donation),
    });
    if (!response.ok) return showFormError(errorText(response.status));
    form.hidden = true;
    form.reset();
    submitButton.disabled = false;
    sentMessage.hidden = false;
    sentMessage.focus();
  } catch {
    showFormError(generalError);
  }
}

function resultRow({ title, author, publicationYear, coverUrl }) {
  const row = resultTemplate.content.firstElementChild.cloneNode(true);
  row.querySelector('.donation-result-title').textContent = title;
  row.querySelector('.donation-result-author').textContent = author ?? 'Ukendt forfatter';
  if (coverUrl) {
    const cover = row.querySelector('img');
    cover.alt = `Forside til ${title}`;
    cover.src = coverUrl;
    cover.hidden = false;
  }
  const choose = row.querySelector('button');
  choose.setAttribute('aria-label', `Vælg bog: ${title}`);
  choose.addEventListener('click', () =>
    openDonationForm({ title, author, publicationYear, coverUrl }),
  );
  return row;
}

function showSearchError(message) {
  searchStatus.textContent = '';
  searchError.textContent = message;
  searchError.hidden = false;
}

function lookupErrorText(status) {
  if (status === 400) return queryError;
  if (status === 401) return 'Log ind for at søge efter bøger.';
  return lookupUnavailable;
}

function normalizeLookupQuery(query) {
  const compact = query.replace(/[\s-]/g, '');
  const isIsbn = /^(?:\d{9}[\dXx]|97[89]\d{10})$/.test(compact);
  return isIsbn ? compact.toUpperCase() : query;
}

async function lookupBooks(query) {
  currentLookup?.abort();
  searchInput.removeAttribute('aria-invalid');
  searchError.hidden = true;
  searchError.textContent = '';
  results.hidden = true;
  results.replaceChildren();

  if (query.length < searchInput.minLength || query.length > searchInput.maxLength) {
    showSearchError(queryError);
    searchInput.setAttribute('aria-invalid', 'true');
    searchInput.focus();
    return;
  }

  const lookup = new AbortController();
  currentLookup = lookup;
  searchStatus.textContent = 'Søger efter bøger…';
  try {
    const params = new URLSearchParams({ q: normalizeLookupQuery(query) });
    const response = await fetch(`/api/book-lookup?${params}`, { signal: lookup.signal });
    if (lookup.signal.aborted) return;
    if (!response.ok) return showSearchError(lookupErrorText(response.status));

    const books = await response.json();
    if (lookup.signal.aborted) return;
    results.replaceChildren(...books.map(resultRow));
    const count = books.length;
    results.hidden = count === 0;
    searchStatus.textContent = count
      ? `${count} ${count === 1 ? 'bog' : 'bøger'} fundet.`
      : 'Ingen bøger fundet.';
  } catch {
    if (!lookup.signal.aborted) showSearchError(lookupUnavailable);
  }
}

addButton.addEventListener('click', () => openDonationForm());

searchForm.addEventListener('submit', (event) => {
  event.preventDefault();
  lookupBooks(searchInput.value.trim());
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (submitButton.disabled) return;
  formError.hidden = true;
  const donation = readDonation();
  if (donation) sendDonation(donation);
});
