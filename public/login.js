/* global document, window */

const generalError = 'Kunne ikke logge ind. Prøv igen senere.';

const form = document.querySelector('#login-form');
const emailInput = form.querySelector('[name="email"]');
const passwordInput = form.querySelector('[name="password"]');
const submitButton = form.querySelector('button[type="submit"]');
const errorMessage = form.querySelector('#login-error');

// Tests replace window.navigateTo because jsdom cannot navigate.
function goTo(url) {
  (window.navigateTo ?? ((target) => window.location.assign(target)))(url);
}

function showError(message) {
  errorMessage.textContent = message;
  errorMessage.hidden = false;
  submitButton.disabled = false;
}

function clearError() {
  errorMessage.textContent = '';
  errorMessage.hidden = true;
}

function missingFields(email, password) {
  const missing = [];
  if (!email) missing.push('e-mail');
  if (!password) missing.push('password');
  return missing;
}

async function readApiError(response) {
  const body = await response.json().catch(() => null);
  return typeof body?.error === 'string' ? body.error : generalError;
}

async function logIn(email, password) {
  submitButton.disabled = true;
  try {
    const response = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (response.ok) return goTo('/');
    showError(await readApiError(response));
  } catch {
    showError(generalError);
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  clearError();

  const email = emailInput.value.trim();
  const password = passwordInput.value;
  const missing = missingFields(email, password);
  if (missing.length > 0) return showError(`Udfyld ${missing.join(' og ')}`);

  logIn(email, password);
});
