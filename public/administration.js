/* global document */

const roleLabels = { user: 'Bruger', volunteer: 'Frivillig', admin: 'Admin' };

const table = document.querySelector('#members-table');
const emptyMessage = document.querySelector('#members-empty');
const errorMessage = document.querySelector('#members-error');

const details = document.querySelector('#member-details');
const detailsHeading = document.querySelector('#member-details-heading');
const detailsError = document.querySelector('#member-details-error');
const detailsContent = document.querySelector('#member-details-content');
const loanList = document.querySelector('#member-details-loans');
const noLoansMessage = document.querySelector('#member-details-no-loans');

// The member whose details were asked for last, so a slow older answer is ignored.
let shownMemberId = null;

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

// textContent is used everywhere so a name or e-mail can never become HTML.
function memberRow({ id, name, email, role }) {
  const row = document.createElement('tr');
  const member = cell(
    textElement('span', 'member-name', name),
    ' ',
    textElement('span', 'member-email', email),
  );
  row.append(member, cell(roleLabels[role] ?? role), cell(detailsButton(id, name)));
  return row;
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
  } else {
    errorMessage.hidden = false;
  }
}

function loanItem({ title, author, loanedAt }) {
  const date = new Date(loanedAt).toLocaleDateString('da-DK');
  return textElement('li', 'member-loan', `${title} – ${author}, lånt ${date}`);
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
  } else {
    detailsError.hidden = false;
  }
}

loadMembers();
