/* global document */

const roleLabels = { user: 'Bruger', volunteer: 'Frivillig', admin: 'Admin' };

const table = document.querySelector('#members-table');
const emptyMessage = document.querySelector('#members-empty');
const errorMessage = document.querySelector('#members-error');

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

// textContent is used everywhere so a name or e-mail can never become HTML.
function memberRow({ name, email, role }) {
  const row = document.createElement('tr');
  const member = cell(
    textElement('span', 'member-name', name),
    ' ',
    textElement('span', 'member-email', email),
  );
  row.append(member, cell(roleLabels[role] ?? role));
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

loadMembers();
