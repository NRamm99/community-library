/* global document, window */

const staffNavigation = document.querySelector('.staff-navigation');
const volunteerLink = staffNavigation.querySelector('[data-role-link="volunteer"]');
const adminLink = staffNavigation.querySelector('[data-role-link="admin"]');

async function getSessionRole() {
  try {
    const response = await fetch('/api/auth/me');
    return response.ok ? (await response.json())?.role : null;
  } catch {
    // Keep staff links hidden when the session cannot be verified.
    return null;
  }
}

async function updateStaffNavigation() {
  staffNavigation.hidden = true;
  const role = await getSessionRole();
  const canVolunteer = role === 'volunteer' || role === 'admin';
  volunteerLink.hidden = !canVolunteer;
  adminLink.hidden = role !== 'admin';
  staffNavigation.hidden = !canVolunteer;
}

const catalogUrl = new URL(window.location.href);
document.querySelector('#catalog-search').value = catalogUrl.searchParams.get('q') ?? '';
for (const link of document.querySelectorAll('.catalog-navigation a')) {
  const category = new URL(link.href).searchParams;
  const isCurrent = ['bookType', 'ageGroup'].every(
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
