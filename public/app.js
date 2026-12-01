// Shortcut: find an element by its id
const $ = (id) => document.getElementById(id);

// Remember the email between Screen 1 and Screen 2
let currentEmail = '';
let currentName = '';
let authBusy = false;
let resendAt = 0;
let resendTimer = null;

function updateResend() {
  clearTimeout(resendTimer);
  const remaining = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
  const button = $('resend-btn');
  button.disabled = authBusy || remaining > 0 || !currentEmail || $('view-code').hidden;
  const countdown = remaining > 60 ? `${Math.floor(remaining/60)}m ${remaining%60}s` : `${remaining}s`;
  button.textContent = remaining > 0 ? `Resend code (${countdown})` : 'Resend code';
  if (remaining > 0 && !$('view-code').hidden) resendTimer = setTimeout(updateResend, 1000);
}

function setAuthBusy(busy) {
  authBusy = busy;
  $('email-form').querySelector('button').disabled = busy;
  $('code-form').querySelector('button').disabled = busy;
  $('back-btn').disabled = busy;
  updateResend();
}

function startResendCooldown(seconds = 60) {
  resendAt = Date.now() + seconds * 1000;
  updateResend();
}

// Show one screen and hide the others
function show(screenId) {
  $('view-email').hidden = screenId !== 'view-email';
  $('view-code').hidden = screenId !== 'view-code';
  $('view-home').hidden = screenId !== 'view-home';
  updateResend();
}

// Show a message under the form (red for errors, green for success)
function showMessage(text, type = 'error') {
  $('message').textContent = text;
  $('message').className = type;
}

// Talk to the server: send data, get the answer back
async function api(path, data) {
  const response = await fetch('/api/auth/' + path, {
    method: data ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: data ? JSON.stringify(data) : undefined,
  });
  const result = await response.json();
  return { ok: response.ok, result, status: response.status, retryAfter: response.headers.get('Retry-After') };
}

// Both initial requests and resends use the same server-side security checks.
async function requestCode(resending) {
  if (authBusy || (resending && ($('view-code').hidden || Date.now() < resendAt || !currentEmail))) return;
  showMessage('');
  setAuthBusy(true);
  try {
    const { ok, result, status, retryAfter } = await api('request-code', {
      email: currentEmail,
      displayName: currentName,
    });
    if (ok) {
      $('code-email').textContent = currentEmail;
      $('code').value = '';
      startResendCooldown();
      show('view-code');
      $('code').focus();
      showMessage(result.message, 'success');
    } else {
      if (resending && (status === 429 || status >= 500)) {
        const seconds = Number(retryAfter);
        // Honour the server deadline, even when the remaining cooldown is short.
        startResendCooldown(Number.isFinite(seconds) && seconds > 0 ? seconds : 60);
      }
      showMessage(result.error || 'Unable to request a code. Please try again.');
    }
  } catch (_) {
    if (resending) startResendCooldown();
    showMessage('Unable to request a code. Check your connection and try again.');
  } finally {
    setAuthBusy(false);
  }
}

$('email-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (authBusy || $('view-email').hidden) return;
  currentEmail = $('email').value.trim();
  currentName = $('name').value.trim();
  await requestCode(false);
});

$('resend-btn').addEventListener('click', () => requestCode(true));

// SCREEN 2: the "Verify and continue" button
$('code-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (authBusy || $('view-code').hidden) return;
  showMessage('');
  setAuthBusy(true);
  try {
    const { ok, result } = await api('verify-code', {
      email: currentEmail,
      code: $('code').value.trim(),
    });
    if (ok) {
      await loadUser();
    } else {
      showMessage(result.error || 'Unable to verify the code. Please try again.');
    }
  } catch (_) {
    showMessage('Unable to verify the code. Check your connection and try again.');
  } finally {
    setAuthBusy(false);
  }
});

// The "Use a different email" link goes back to Screen 1
$('back-btn').addEventListener('click', () => {
  if (authBusy) return;
  showMessage('');
  show('view-email');
});

// Timer for the trip from the welcome screen to the listings
let goToListings = null;

// Ask the server who's logged in, then show the right screen
async function loadUser() {
  const { ok, result } = await api('me');
  if (ok) {
    $('user-name').textContent = result.user.display_name;
    show('view-home');
    showMessage('');
    // Show "Welcome, name!" for a moment, then go to the listings
    goToListings = setTimeout(() => {
      window.location.href = '/browse.html';
    }, 1500);
  } else {
    show('view-email');
  }
}

// The "Log out" button
$('logout-btn').addEventListener('click', async () => {
  clearTimeout(goToListings);   // stay here instead of going to the listings
  try {
    const { ok, result } = await api('logout', {});
    if (!ok) return showMessage(result.error || 'Unable to log out. Please try again.');
    show('view-email');
    showMessage('You are logged out.', 'success');
  } catch (_) {
    showMessage('Unable to log out. Please try again.');
  }
});

// When the page first opens, check if the student is already logged in.
setAuthBusy(true);
loadUser().catch(() => showMessage('Unable to check your session. Please try again.'))
  .finally(() => setAuthBusy(false));