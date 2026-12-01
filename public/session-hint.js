/* Page-local session hint for optional features; never an authorisation check. */
(() => {
  'use strict';
  let pending;
  let generation = 0;
  function read() {
    if (pending) return pending;
    const current = generation;
    pending = (async () => {
      try {
        const response = await fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' });
        if (response.status === 401) return { guest: true, user: null };
        if (response.ok) {
          const { user } = await response.json();
          if (user?.id) return { guest: false, user };
        }
      } catch (_) { /* A network failure is not proof of a guest session. */ }
      if (current === generation) pending = undefined;
      return { guest: false, user: null };
    })();
    return pending;
  }
  function noteGuest() {
    generation++;
    pending = Promise.resolve({ guest: true, user: null });
  }
  window.UniMarketSession = { read, noteGuest };
  window.addEventListener('pageshow', event => {
    if (event.persisted) { generation++; pending = undefined; }
  });
})();
