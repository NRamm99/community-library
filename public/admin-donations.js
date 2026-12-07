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
  const approvalForm = byId('donation-approval-form');
  const shelfSelect = byId('donation-shelf');
  const approveButton = byId('donation-approve');
  const shelfStatus = byId('donation-shelf-status');
  const shelfError = byId('donation-shelf-error');
  const approvalStatus = byId('donation-approval-status');
  const approvalError = byId('donation-approval-error');
  const rejectButton = byId('donation-reject');
  const editButton = byId('donation-edit');
  const editForm = byId('donation-edit-form');
  const editFields = byId('donation-edit-fields');
  const editError = byId('donation-edit-error');
  const saveButton = byId('donation-edit-save');
  const cancelEditButton = byId('donation-edit-cancel');
  const endpoint = '/api/admin/donations';
  const dateFormat = new Intl.DateTimeFormat('da-DK', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/Copenhagen',
  });
  let loadingList = false;
  let detailRequest = 0;
  let donationToApprove;
  let approving = false;
  let selectedDonation;
  let saving = false;

  byId('donation-edit-year').max = new Date().getFullYear();

  function showMessage(element, message = '') {
    element.textContent = message;
    element.hidden = !message;
  }

  function updateApprovalControls() {
    shelfSelect.disabled = approving || shelfSelect.options.length === 1;
    approveButton.disabled = shelfSelect.disabled || !shelfSelect.value || !editForm.hidden;
    editButton.disabled = approving || !editForm.hidden;
    rejectButton.disabled = approving || !editForm.hidden;
    for (const button of rows.querySelectorAll('button')) {
      button.disabled = approving || !editForm.hidden;
    }
  }

  function resetApproval() {
    donationToApprove = undefined;
    selectedDonation = undefined;
    approvalForm.hidden = true;
    shelfSelect.options.length = 1;
    shelfSelect.value = '';
    showMessage(shelfStatus);
    showMessage(shelfError);
    updateApprovalControls();
  }

  async function loadShelves(currentRequest, preferredShelfId) {
    showMessage(shelfStatus, 'Henter hylder…');
    try {
      const response = await fetch('/api/shelves');
      if (!response.ok) throw new Error('Shelves unavailable');
      const shelves = await response.json();
      if (!Array.isArray(shelves)) throw new Error('Invalid shelf list');
      if (currentRequest !== detailRequest) return;

      for (const { id, code, genre } of shelves) {
        const option = document.createElement('option');
        option.value = id;
        option.textContent = `Hylde ${code} – ${genre}`;
        shelfSelect.append(option);
      }
      shelfSelect.value = preferredShelfId;
      if (shelfSelect.selectedIndex < 0) shelfSelect.value = '';
      showMessage(shelfStatus, shelves.length ? '' : 'Der er ingen hylder at vælge.');
      updateApprovalControls();
    } catch {
      if (currentRequest !== detailRequest) return;
      showMessage(shelfStatus);
      showMessage(shelfError, 'Kunne ikke hente hylderne. Vælg donationen igen for at prøve igen.');
    }
  }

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

  async function showDetails(id, button, preferredShelfId = '') {
    const currentRequest = ++detailRequest;
    resetApproval();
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
      if (currentRequest !== detailRequest) return;
      selectedDonation = donation;
      renderDetails(donation);
      if (donation.status === 'pending') {
        donationToApprove = id;
        approvalForm.hidden = false;
        loadShelves(currentRequest, preferredShelfId);
      }
    } catch {
      if (currentRequest === detailRequest) detailsError.hidden = false;
    } finally {
      if (currentRequest === detailRequest) detailsLoading.hidden = true;
    }
  }

  function setApproving(value) {
    approving = value;
    approvalForm.setAttribute('aria-busy', String(value));
    updateApprovalControls();
  }

  function readDonationChanges() {
    const changes = {};
    for (const input of editFields.elements) {
      const value = input.value.trim();
      if (value === String(selectedDonation[input.name] ?? '')) continue;
      if (input.name === 'publicationYear') {
        changes[input.name] = value ? input.valueAsNumber : null;
      } else {
        changes[input.name] = value || null;
      }
    }
    return changes;
  }

  function openEditor() {
    if (selectedDonation?.status !== 'pending' || approving || !editForm.hidden) return;
    for (const input of editFields.elements) {
      input.value = selectedDonation[input.name] ?? '';
    }
    showMessage(approvalError);
    showMessage(approvalStatus);
    showMessage(editError);
    editForm.hidden = false;
    saveButton.disabled = true;
    updateApprovalControls();
    byId('donation-edit-title').focus();
  }

  function closeEditor() {
    editForm.hidden = true;
    updateApprovalControls();
    editButton.focus();
  }

  function setSaving(value) {
    saving = value;
    editForm.setAttribute('aria-busy', String(value));
    editFields.disabled = value;
    cancelEditButton.disabled = value;
    saveButton.disabled = value;
  }

  async function saveDonation(event) {
    event.preventDefault();
    if (editForm.hidden || saving || panel.hidden) return;
    const changes = readDonationChanges();
    if (!Object.keys(changes).length) return;
    const url = `${endpoint}/${encodeURIComponent(selectedDonation.id)}`;
    const retryMessage = 'Kunne ikke gemme ændringerne. Prøv igen.';
    let refreshList = false;
    showMessage(editError);
    setSaving(true);
    try {
      const response = await fetch(url, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(changes),
      });
      if (response.ok) {
        selectedDonation = await response.json();
        renderDetails(selectedDonation);
        const rowButton = rows.querySelector('button[aria-pressed="true"]');
        rowButton.querySelector('strong').textContent = selectedDonation.title;
        rowButton.querySelector('span').textContent = selectedDonation.author;
        closeEditor();
        showMessage(approvalStatus, 'Donationen er opdateret.');
      } else if (response.status === 404 || response.status === 409) {
        refreshList = true;
        closeEditor();
        showMessage(
          approvalError,
          response.status === 409
            ? 'Donationen er allerede behandlet.'
            : 'Donationen findes ikke længere.',
        );
      } else {
        const messages = {
          400: 'Kontrollér oplysningerne og prøv igen.',
          401: 'Log ind igen for at gemme ændringerne.',
          403: 'Du skal være administrator for at redigere donationen.',
        };
        showMessage(editError, messages[response.status] ?? retryMessage);
      }
    } catch {
      showMessage(editError, retryMessage);
    } finally {
      setSaving(false);
    }
    if (refreshList) {
      await loadDonations();
      if (!panel.hidden) approvalError.focus();
    } else if (!editError.hidden) {
      editError.focus();
    }
  }

  async function approveDonation(event) {
    event.preventDefault();
    if (approveButton.disabled || !donationToApprove || panel.hidden) return;

    const url = `${endpoint}/${encodeURIComponent(donationToApprove)}/approve`;
    const shelfId = shelfSelect.value;
    const retryMessage = 'Kunne ikke godkende donationen. Prøv igen.';
    let refreshList = false;
    showMessage(approvalError);
    showMessage(approvalStatus, 'Godkender donationen…');
    setApproving(true);
    try {
      const response = await fetch(url, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shelfId }),
      });
      if (response.ok) {
        refreshList = true;
        showMessage(approvalStatus, 'Donationen er godkendt. Bogen er nu i kataloget.');
      } else {
        refreshList = response.status === 404 || response.status === 409;
        const messages = {
          400: 'Vælg en gyldig hylde og prøv igen.',
          401: 'Log ind igen for at godkende donationen.',
          403: 'Du skal være administrator for at godkende donationen.',
          404: 'Donationen findes ikke længere.',
          409: 'Donationen er allerede behandlet.',
        };
        showMessage(approvalStatus);
        showMessage(approvalError, messages[response.status] ?? retryMessage);
      }
    } catch {
      showMessage(approvalStatus);
      showMessage(approvalError, retryMessage);
    } finally {
      setApproving(false);
    }
    if (refreshList) {
      await loadDonations();
      if (!panel.hidden) (approvalError.hidden ? approvalStatus : approvalError).focus();
    }
  }

  // Rejecting cannot be undone, so the admin confirms first.
  async function rejectDonation() {
    if (rejectButton.disabled || !donationToApprove || panel.hidden) return;
    if (!window.confirm('Vil du afvise donationen? Det kan ikke fortrydes.')) return;

    const url = `${endpoint}/${encodeURIComponent(donationToApprove)}/reject`;
    const retryMessage = 'Kunne ikke afvise donationen. Prøv igen.';
    let refreshList = false;
    showMessage(approvalError);
    showMessage(approvalStatus, 'Afviser donationen…');
    setApproving(true);
    try {
      const response = await fetch(url, { method: 'PATCH' });
      if (response.ok) {
        refreshList = true;
        showMessage(approvalStatus, 'Donationen er afvist.');
      } else {
        refreshList = response.status === 404 || response.status === 409;
        const messages = {
          401: 'Log ind igen for at afvise donationen.',
          403: 'Du skal være administrator for at afvise donationen.',
          404: 'Donationen findes ikke længere.',
          409: 'Donationen er allerede behandlet.',
        };
        showMessage(approvalStatus);
        showMessage(approvalError, messages[response.status] ?? retryMessage);
      }
    } catch {
      showMessage(approvalStatus);
      showMessage(approvalError, retryMessage);
    } finally {
      setApproving(false);
    }
    if (refreshList) {
      await loadDonations();
      if (!panel.hidden) (approvalError.hidden ? approvalStatus : approvalError).focus();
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
    button.addEventListener('click', () => {
      showMessage(approvalStatus);
      showMessage(approvalError);
      showDetails(donation.id, button);
    });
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
    if (loadingList || approving || !editForm.hidden) return;
    loadingList = true;
    const selectedId = rows.querySelector('button[aria-pressed="true"]')?.dataset.donationId;
    const selectedShelfId = shelfSelect.value;
    detailRequest += 1;
    resetApproval();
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
        const choice = selected ?? rows.querySelector('button');
        if (choice) showDetails(choice.dataset.donationId, choice, selected ? selectedShelfId : '');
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
  shelfSelect.addEventListener('change', updateApprovalControls);
  approvalForm.addEventListener('submit', approveDonation);
  rejectButton.addEventListener('click', rejectDonation);
  editButton.addEventListener('click', openEditor);
  cancelEditButton.addEventListener('click', closeEditor);
  editForm.addEventListener('input', () => {
    saveButton.disabled = saving || !Object.keys(readDonationChanges()).length;
  });
  editForm.addEventListener('submit', saveDonation);
  cover.addEventListener('error', () => {
    cover.hidden = true;
  });
  loadDonations();
})();
