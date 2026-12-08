/* global document, window */

const roleLabels = { user: 'Bruger', volunteer: 'Frivillig', admin: 'Admin' };

const table = document.querySelector('#members-table');
const emptyMessage = document.querySelector('#members-empty');
const errorMessage = document.querySelector('#members-error');
const statusMessage = document.querySelector('#members-status');

const details = document.querySelector('#member-details');
const detailsHeading = document.querySelector('#member-details-heading');
const detailsError = document.querySelector('#member-details-error');
const detailsContent = document.querySelector('#member-details-content');
const loanList = document.querySelector('#member-details-loans');
const noLoansMessage = document.querySelector('#member-details-no-loans');
const incidentList = document.querySelector('#member-details-incidents');
const noIncidentsMessage = document.querySelector('#member-details-no-incidents');
const incidentsError = document.querySelector('#member-details-incidents-error');

const incidentLabels = {
  lost_by_borrower: 'Mistet',
  damaged_by_borrower: 'Ødelagt af låner',
  damaged_at_loan: 'I stykker ved udlån',
  worn_out: 'Slidt',
};
const incidentDateFormat = new Intl.DateTimeFormat('da-DK', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Europe/Copenhagen',
});

// The member whose details were asked for last, so a slow older answer is ignored.
let shownMemberId = null;

// The role dropdown of every member by id, so the signed-in admin's own can be locked.
const roleSelects = new Map();

function cell(...content) {
  const element = document.createElement('td');
  element.append(...content);
  return element;
}

function textElement(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

function contactHref(email) {
  return `mailto:${encodeURIComponent(email)}`;
}

// The visible text is the same in every row, so the label names the member for screen readers.
function detailsButton(id, name) {
  const button = textElement('button', 'details-button', 'Vis detaljer');
  button.type = 'button';
  button.setAttribute('aria-label', `Vis detaljer for ${name}`);
  button.addEventListener('click', () => loadMemberDetails(id));
  return button;
}

function showStatus(text, isError) {
  statusMessage.textContent = text;
  statusMessage.classList.toggle('is-error', isError);
}

async function saveRole(id, role) {
  try {
    const response = await fetch(`/api/admin/users/${encodeURIComponent(id)}/role`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

// The old role is put back when saving fails, so the dropdown always shows the saved role.
async function changeRole(select, id) {
  const role = select.value;
  select.disabled = true;
  const saved = await saveRole(id, role);
  select.disabled = false;

  if (!saved) {
    select.value = select.dataset.savedRole;
    showStatus('Kunne ikke ændre rollen. Prøv igen.', true);
    return;
  }
  select.dataset.savedRole = role;
  showStatus('Rollen er gemt.', false);
  if (id === shownMemberId) {
    document.querySelector('#member-details-role').textContent = roleLabels[role];
  }
}

function roleSelect(id, name, role) {
  const select = document.createElement('select');
  select.className = 'role-select';
  select.setAttribute('aria-label', `Rolle for ${name}`);
  for (const [value, label] of Object.entries(roleLabels)) {
    const option = textElement('option', '', label);
    option.value = value;
    option.selected = value === role;
    select.append(option);
  }
  select.dataset.savedRole = role;
  select.addEventListener('change', () => changeRole(select, id));
  roleSelects.set(id, select);
  return select;
}

// textContent is used everywhere so a name or e-mail can never become HTML.
function memberRow({ id, name, email, role, isGlobalAdmin, incidentCount }) {
  const row = document.createElement('tr');
  const member = cell(
    textElement('span', 'member-name', name),
    ' ',
    textElement('span', 'member-email', email),
  );
  const select = roleSelect(id, name, role);
  // The server refuses to change the global admin's role, so the dropdown is locked as well.
  if (isGlobalAdmin) {
    select.disabled = true;
    select.title = 'Den globale admin kan ikke ændre rolle';
  }
  // A missing count counts as 0.
  const incidents = cell(String(incidentCount ?? 0));
  row.append(member, cell(select), incidents, cell(detailsButton(id, name)));
  return row;
}

// The id of the signed-in admin, or null when it cannot be read.
async function currentUserId() {
  try {
    const response = await fetch('/api/auth/me');
    return response.ok ? (await response.json()).id : null;
  } catch {
    return null;
  }
}

// The server refuses a change of your own role, so the dropdown is locked as well.
// If the current user cannot be read, nothing is locked and the server still says no.
async function lockOwnRole() {
  const own = roleSelects.get(await currentUserId());
  // The global admin's dropdown is already locked, with its own explanation.
  if (!own || own.disabled) return;
  own.disabled = true;
  own.title = 'Du kan ikke ændre din egen rolle';
}

function showMembers(members) {
  if (members.length === 0) {
    emptyMessage.hidden = false;
    return;
  }
  table.querySelector('tbody').replaceChildren(...members.map(memberRow));
  table.hidden = false;
}

async function loadMembers() {
  let members = null;
  try {
    const response = await fetch('/api/admin/users');
    if (response.ok) members = await response.json();
  } catch {
    members = null;
  }

  if (Array.isArray(members)) {
    showMembers(members);
    await lockOwnRole();
  } else {
    errorMessage.hidden = false;
  }
}

function loanItem({ title, author, loanedAt }) {
  const date = new Date(loanedAt).toLocaleDateString('da-DK');
  return textElement('li', 'member-loan', `${title} – ${author}, lånt ${date}`);
}

function incidentItem({ type, createdAt, note, book }) {
  const title = book?.title ?? 'Ukendt bog';
  const date = incidentDateFormat.format(new Date(createdAt));
  const text = `${incidentLabels[type] ?? type} – ${title}, ${date}`;
  return textElement('li', 'member-incident', note ? `${text} – ${note}` : text);
}

function showMemberIncidents(incidents) {
  incidentsError.hidden = incidents !== null;
  const list = incidents ?? [];
  incidentList.replaceChildren(...list.map(incidentItem));
  noIncidentsMessage.hidden = incidents === null || list.length > 0;
}

// The incidents are fetched apart from the details, so they never hide the contact details.
async function loadMemberIncidents(id) {
  let incidents = null;
  try {
    const response = await fetch(`/api/admin/users/${encodeURIComponent(id)}/reports`);
    if (response.ok) incidents = await response.json();
  } catch {
    incidents = null;
  }
  if (id !== shownMemberId) return;
  showMemberIncidents(Array.isArray(incidents) ? incidents : null);
}

function showMemberDetails({ name, email, role, activeLoans }) {
  document.querySelector('#member-details-name').textContent = name;
  document.querySelector('#member-details-email').textContent = email;
  document.querySelector('#member-details-role').textContent = roleLabels[role] ?? role;
  document.querySelector('#member-details-contact').href = contactHref(email);
  loanList.replaceChildren(...activeLoans.map(loanItem));
  noLoansMessage.hidden = activeLoans.length > 0;
  detailsContent.hidden = false;
}

async function loadMemberDetails(id) {
  shownMemberId = id;
  details.hidden = false;
  detailsContent.hidden = true;
  detailsError.hidden = true;
  incidentList.replaceChildren();
  noIncidentsMessage.hidden = true;
  incidentsError.hidden = true;
  detailsHeading.focus();

  let member = null;
  try {
    const response = await fetch(`/api/admin/users/${encodeURIComponent(id)}`);
    if (response.ok) member = await response.json();
  } catch {
    member = null;
  }

  if (id !== shownMemberId) return;
  if (Array.isArray(member?.activeLoans)) {
    showMemberDetails(member);
    await loadMemberIncidents(id);
  } else {
    detailsError.hidden = false;
  }
}

// A link to #medlem/<id> (fx from the follow-up list under Udlån) opens that member's details.
// Clicks are handled here instead of on hashchange, so clicking the same link twice still works.
const memberLinkPrefix = '#medlem/';

// A broken link such as #medlem/%E0 cannot be decoded. It is then looked up as it is,
// so the server answers 400 and the usual "Kunne ikke hente medlemmet" message is shown.
function memberIdFromHash(hash) {
  const id = hash.slice(memberLinkPrefix.length);
  try {
    return decodeURIComponent(id);
  } catch {
    return id;
  }
}

function openMemberFromLink(hash) {
  if (!hash.startsWith(memberLinkPrefix)) return false;
  const id = memberIdFromHash(hash);
  if (!id) return false;
  // Clicking the tab lets admin-books.js, which owns the tab switching, show the members panel.
  document.querySelector('#members-tab').click();
  loadMemberDetails(id);
  return true;
}

document.addEventListener('click', (event) => {
  const link = event.target.closest?.(`a[href^="${memberLinkPrefix}"]`);
  if (!link) return;
  event.preventDefault();
  const hash = link.getAttribute('href');
  window.history.replaceState(null, '', hash);
  openMemberFromLink(hash);
});

loadMembers();
openMemberFromLink(window.location.hash);
