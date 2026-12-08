/* global document, window */

const errorMessage = document.querySelector('.form-error');
const statusMessage = document.querySelector('.form-status');
const retryError = 'Noget gik galt. Prøv igen senere.';
const invalidEmail = 'Indtast en gyldig e-mailadresse.';
const invalidLink = 'Nulstillingslinket er ugyldigt eller udløbet.';
const passwordLengthError = 'Dit nye password skal være mellem 8 og 128 tegn.';
const resetErrors = new Map([
  ['Password must be between 8 and 128 characters', passwordLengthError],
  [
    'New password must differ from the current password',
    'Vælg et andet password end dit nuværende.',
  ],
]);

function showMessage(element, message) {
  element.textContent = message;
  element.hidden = !message;
}

async function submitRequest(button, path, body) {
  button.disabled = true;
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (response.ok) return { ok: true };
    const error = response.status === 400 ? (await response.json()).error : null;
    return { ok: false, error };
  } catch {
    return { ok: false };
  } finally {
    button.disabled = false;
  }
}

function setupForgotPassword(form) {
  const emailInput = form.querySelector('#reset-email');
  const button = form.querySelector('button');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (button.disabled) return;
    showMessage(errorMessage, '');
    showMessage(statusMessage, '');

    const email = emailInput.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      showMessage(errorMessage, invalidEmail);
      return;
    }

    const result = await submitRequest(button, '/api/auth/forgot-password', { email });
    if (result.ok) {
      showMessage(
        statusMessage,
        'Hvis e-mailadressen er registreret, er der sendt et nulstillingslink.',
      );
      return;
    }
    showMessage(errorMessage, result.error === 'Invalid email' ? invalidEmail : retryError);
  });
}

function finishResetForm(form) {
  form.reset();
  form.hidden = true;
}

function showInvalidLink(form) {
  finishResetForm(form);
  showMessage(errorMessage, invalidLink);
  const newLink = document.querySelector('#request-new-link');
  newLink.hidden = false;
  return newLink;
}

function setupResetPassword(form) {
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
  if (!token || !/^[a-zA-Z0-9_-]{43}$/.test(token)) {
    showInvalidLink(form);
    return;
  }
  const passwordInput = form.querySelector('#new-password');
  const confirmationInput = form.querySelector('#confirm-password');
  const button = form.querySelector('button');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (button.disabled || form.hidden) return;
    showMessage(errorMessage, '');

    const newPassword = passwordInput.value;
    const length = [...newPassword].length;
    if (length < 8 || length > 128) {
      showMessage(errorMessage, passwordLengthError);
      return;
    }
    if (newPassword !== confirmationInput.value) {
      showMessage(errorMessage, 'De indtastede passwords matcher ikke.');
      return;
    }

    const result = await submitRequest(button, '/api/auth/reset-password', { token, newPassword });
    if (result.ok) {
      finishResetForm(form);
      window.history.replaceState(null, '', window.location.pathname);
      showMessage(statusMessage, 'Dit password er blevet ændret.');
      statusMessage.focus();
      return;
    }
    if (result.error === 'Invalid or expired reset token') {
      showInvalidLink(form).focus();
      return;
    }
    showMessage(errorMessage, resetErrors.get(result.error) ?? retryError);
  });
}

const forgotForm = document.querySelector('#forgot-password-form');
if (forgotForm) setupForgotPassword(forgotForm);
const resetForm = document.querySelector('#reset-password-form');
if (resetForm) setupResetPassword(resetForm);
