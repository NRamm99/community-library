/* global document, window */

const staffNavigation = document.querySelector('.staff-navigation');
const volunteerLink = staffNavigation.querySelector('[data-role-link="volunteer"]');
const adminLink = staffNavigation.querySelector('[data-role-link="admin"]');
const loginLink = document.querySelector('[data-session-link="login"]');
const logoutButton = document.querySelector('[data-session-link="logout"]');
const logoutError = document.querySelector('#logout-error');

// Tests replace window.navigateTo because jsdom cannot navigate.
function goTo(url) {
  (window.navigateTo ?? ((target) => window.location.assign(target)))(url);
}

async function getSession() {
  try {
    const response = await fetch('/api/auth/me');
    if (response.ok) return { role: (await response.json())?.role ?? null, known: true };
    // A 401 means nobody is logged in. Other errors leave the session unknown.
    return { role: null, known: response.status === 401 };
  } catch {
    // Keep staff links and session controls hidden when the session cannot be verified.
    return { role: null, known: false };
  }
}

async function updateStaffNavigation() {
  staffNavigation.hidden = true;
  loginLink.hidden = true;
  logoutButton.hidden = true;
  const { role, known } = await getSession();
  const canVolunteer = role === 'volunteer' || role === 'admin';
  volunteerLink.hidden = !canVolunteer;
  adminLink.hidden = role !== 'admin';
  staffNavigation.hidden = !canVolunteer;
  loginLink.hidden = !known || role !== null;
  logoutButton.hidden = !known || role === null;
}

logoutButton.addEventListener('click', async () => {
  logoutError.hidden = true;
  try {
    const response = await fetch('/api/auth/logout', { method: 'POST' });
    if (response.ok) return goTo('/login');
  } catch {
    // Fall through to the message below.
  }
  logoutError.hidden = false;
});

const catalogUrl = new URL(window.location.href);
const isCatalog = catalogUrl.pathname === '/' || catalogUrl.pathname === '/index.html';
document.querySelector('#catalog-search').value = catalogUrl.searchParams.get('q') ?? '';
for (const link of document.querySelectorAll('.catalog-navigation a')) {
  const category = new URL(link.href).searchParams;
  const isCurrent =
    isCatalog &&
    ['bookType', 'ageGroup'].every(
      (filter) => category.get(filter) === catalogUrl.searchParams.get(filter),
    );
  if (isCurrent) {
    link.setAttribute('aria-current', 'page');
  } else {
    link.removeAttribute('aria-current');
  }
}

updateStaffNavigation();
window.addEventListener('pageshow', (event) => {
  if (event.persisted) updateStaffNavigation();
});
