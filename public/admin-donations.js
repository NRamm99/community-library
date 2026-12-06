/* global document, window */

(() => {
  const byId = (id) => document.getElementById(id);
  const tab = byId('donations-tab');
  const panel = byId('admin-donations');
  const list = byId('donations-list');
  const rows = list.querySelector('tbody');
  const empty = byId('donations-empty');
  const loading = byId('donations-loading');
  const listError = byId('donations-error');
  const details = byId('donation-details');
  const detailsLoading = byId('donation-details-loading');
  const detailsError = byId('donation-details-error');
  const cover = byId('donation-cover');
  const endpoint = '/api/admin/donations';
  const dateFormat = new Intl.DateTimeFormat('da-DK', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/Copenhagen',
  });
  let loadingList = false;
  let detailRequest = 0;

  function renderDetails(donation) {
    byId('donation-title').textContent = donation.title;
    byId('donation-author').textContent = [donation.author, donation.publicationYear]
      .filter(Boolean)
      .join(' · ');
    const description = byId('donation-description');
    description.textContent = donation.description ?? '';
    description.hidden = !donation.description;
    const typeLabels = { fiction: 'Fiktion', nonfiction: 'Fakta' };
    byId('donation-genre').textContent = [donation.genre, typeLabels[donation.type]]
      .filter(Boolean)
      .join(' · ');
    byId('donation-age-group').textContent = donation.ageGroup;
    byId('donation-donor').textContent = donation.donor?.name ?? 'Ukendt donor';

    cover.removeAttribute('src');
    cover.hidden = true;
    if (/^https?:\/\//i.test(donation.coverUrl ?? '')) {
      cover.src = donation.coverUrl;
      cover.hidden = false;
    }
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
      if (!response.ok) throw new Error('Donation unavailable');
      const donation = await response.json();
      if (currentRequest === detailRequest) renderDetails(donation);
    } catch {
      if (currentRequest === detailRequest) detailsError.hidden = false;
    } finally {
      if (currentRequest === detailRequest) detailsLoading.hidden = true;
    }
  }

  function donationRow(donation, isNew) {
    const row = document.createElement('tr');
    const book = row.insertCell();
    const date = row.insertCell();
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.donationId = donation.id;
    button.setAttribute('aria-pressed', 'false');
    const title = document.createElement('strong');
    title.textContent = donation.title;
    const author = document.createElement('span');
    author.textContent = donation.author;
    button.append(title, author);
    if (isNew) {
      const badge = document.createElement('span');
      badge.className = 'donation-new';
      badge.textContent = 'Ny';
      button.append(badge);
    }
    button.addEventListener('click', () => showDetails(donation.id, button));
    book.append(button);
    const received = document.createElement('time');
    received.dateTime = donation.createdAt;
    received.textContent = dateFormat.format(new Date(donation.createdAt));
    date.append(received);
    return row;
  }

  async function getNotifiedDonations() {
    try {
      const response = await fetch('/api/notifications');
      if (!response.ok) return new Set();
      const notifications = await response.json();
      return new Set(
        notifications
          .filter(
            ({ audience, type, referenceType, handledAt }) =>
              audience === 'admin' &&
              type === 'new_donation' &&
              referenceType === 'donation' &&
              handledAt === null,
          )
          .map(({ referenceId }) => referenceId),
      );
    } catch {
      return new Set();
    }
  }

  async function loadDonations() {
    if (loadingList) return;
    loadingList = true;
    const selectedId = rows.querySelector('button[aria-pressed="true"]')?.dataset.donationId;
    detailRequest += 1;
    loading.hidden = false;
    list.hidden = true;
    empty.hidden = true;
    listError.hidden = true;
    details.hidden = true;
    detailsLoading.hidden = true;
    detailsError.hidden = true;
    try {
      const notifiedDonations = getNotifiedDonations();
      const response = await fetch(endpoint);
      if (!response.ok) throw new Error('Donation list unavailable');
      const donations = await response.json();
      if (!Array.isArray(donations)) throw new Error('Invalid donation list');
      tab.textContent = `Donationer (${donations.length})`;
      const notifiedIds = await notifiedDonations;
      rows.replaceChildren(
        ...donations.map((donation) => donationRow(donation, notifiedIds.has(donation.id))),
      );
      list.hidden = donations.length === 0;
      empty.hidden = donations.length !== 0;
      if (!panel.hidden) {
        const selected = [...rows.querySelectorAll('button')].find(
          (button) => button.dataset.donationId === selectedId,
        );
        (selected ?? rows.querySelector('button'))?.click();
      }
    } catch {
      listError.hidden = false;
    } finally {
      loadingList = false;
      loading.hidden = true;
    }
  }

  tab.addEventListener('click', loadDonations);
  window.addEventListener('focus', loadDonations);
  cover.addEventListener('error', () => {
    cover.hidden = true;
  });
  loadDonations();
})();
