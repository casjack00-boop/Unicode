// ---------- 1. Grab the page elements we need to fill in ----------
const statusEl   = document.getElementById('status');
const itemEl     = document.getElementById('item');
const messageBtn = document.getElementById('message-btn');
const comingSoon = document.getElementById('coming-soon');

// ---------- 2. Helpers ----------

// Show a message (like "Listing not found.") and keep the item hidden
function showError(message, retry = false) {
  statusEl.textContent = message;
  statusEl.classList.add('error');
  statusEl.hidden = false;
  itemEl.hidden = true;

  // Give them a way back
  const back = document.createElement('a');
  back.href = '/browse.html';
  back.textContent = 'Back to Browse';
  back.className = 'status-back';
  statusEl.appendChild(document.createElement('br'));
  statusEl.appendChild(back);
  if (retry) {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'status-retry';
    button.textContent = 'Retry loading listing';
    button.addEventListener('click', () => location.reload());
    statusEl.appendChild(button);
  }
}

// 6000 cents -> "$60", 2550 -> "$25.50", 0 -> "Free"
function formatPrice(cents) {
  if (cents === 0) return 'Free';
  const dollars = cents / 100;
  return '$' + (Number.isInteger(dollars) ? dollars : dollars.toFixed(2));
}

// "Maya Johnson" -> "MJ"
function initials(name) {
  return String(name || '?').trim().split(/\s+/).slice(0, 2)
    .map((part) => part[0].toUpperCase()).join('');
}

// created_at -> "Posted today" / "Posted 2 days ago"
function postedAgo(dateText) {
  const days = Math.floor((Date.now() - new Date(dateText)) / 86400000);
  if (!Number.isFinite(days)) return '';
  if (days <= 0) return 'Posted today';
  if (days === 1) return 'Posted yesterday';
  return `Posted ${days} days ago`;
}

// Open the interactive gallery when listing photos are available.
function showPhotos(photos, title) {
  window.UniMarketPhotoGallery.mount(document.getElementById('photo'), photos, title);
}

// "like_new" -> "Like New", "textbooks" -> "Textbooks"
function formatLabel(text) {
  return String(text ?? '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

// Put text into the element with the given id.
// textContent (not innerHTML) keeps user-typed text from being run as code.
function setText(id, value) {
  document.getElementById(id).textContent = value ?? '';
}

// Owner actions are never revealed from a URL parameter or local storage.
async function showOwnerActions(listing) {
  const menu = document.getElementById('listing-owner-menu');
  const edit = document.getElementById('edit-own-listing');
  menu.hidden = true;
  menu.open = false;
  edit.hidden = true;
  try {
    let user;
    if (window.UniMarketSession) ({ user } = await window.UniMarketSession.read());
    else {
      const response = await fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) return;
      ({ user } = await response.json());
    }
    if (!user?.id || String(user.id) !== String(listing.seller_id)) return;
    if (listing.status === 'active') {
      edit.href = '/post.html?edit=' + encodeURIComponent(listing.id) + '&from=item';
      edit.hidden = false;
    }
    menu.hidden = false;
  } catch { /* The public item remains usable; ownership is not established. */ }
}
const ownerMenu = document.getElementById('listing-owner-menu');
document.addEventListener('click', event => {
  if (ownerMenu.open && !ownerMenu.contains(event.target)) ownerMenu.open = false;
});
ownerMenu.addEventListener('keydown', event => {
  if (event.key === 'Escape' && ownerMenu.open) {
    ownerMenu.open = false;
    ownerMenu.querySelector('summary').focus();
  }
});
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });

// ---------- 3. Load the listing ----------
async function loadListing() {
  // Read the id out of the address: item.html?id=1  ->  "1"
  const id = new URLSearchParams(location.search).get('id');

  if (!id) {
    showError('Listing not found.');
    return;
  }

  try {
    // Ask the server for this listing
    const response = await fetch('/api/listings/' + encodeURIComponent(id));

    // A missing item comes back as an error status (like 404)
    if (!response.ok) {
      if (response.status === 404 || response.status === 400) showError('Listing not found.');
      else showError('Unable to load this listing. Please try again.', true);
      return;
    }

    const data = await response.json();   // { listing: {...} }
    const listing = data.listing;

    if (!listing) {
      showError('Listing not found.');
      return;
    }

    // Fill in the page
    const reportLink = document.getElementById('report-listing');
    reportLink.href = '/safety.html?listing=' + encodeURIComponent(listing.id);
    reportLink.hidden = false;
    setText('price', formatPrice(listing.price_cents));
    setText('title', listing.title);
    setText('condition', formatLabel(listing.condition));
    setText('category', formatLabel(listing.category));
    setText('description', listing.description);
    const isbnDetails = document.getElementById('isbn-details');
    if (isbnDetails) {
      isbnDetails.hidden = !(listing.category === 'textbooks' && listing.isbn);
      isbnDetails.textContent = isbnDetails.hidden ? '' : 'ISBN: ' + listing.isbn;
    }
    const dimensionsPanel = document.getElementById('item-dimensions');
    if (listing.category === 'furniture' && listing.dimension_unit && listing.width_measure != null && listing.height_measure != null && listing.depth_measure != null) {
      const values = [listing.width_measure, listing.height_measure, listing.depth_measure].map(Number);
      dimensionsPanel.textContent = `Dimension: ${values.join(' × ')} ${listing.dimension_unit} (W × H × D)`;
      dimensionsPanel.hidden = false;
    }
    setText('posted', postedAgo(listing.created_at));
    setText('seller-name', listing.seller_name);

    document.getElementById('seller-name').href =
      '/profile.html?id=' + encodeURIComponent(listing.seller_id);

    setText('seller-initials', initials(listing.seller_name));

    setText('seller-initials', initials(listing.seller_name));
    setText('seller-housing', listing.seller_housing ? ' · ' + formatLabel(listing.seller_housing).replace('Campus', 'campus') : '');
    setText('meeting-spot', listing.meeting_spot || 'Ask the seller');

    // Show the listing's photos (if it has any)
    if (listing.photos && listing.photos.length > 0) {
      showPhotos(listing.photos, listing.title);
    }

    // Seller rating (stars + rate form)
    loadRating(listing.seller_id);
    document.title = listing.title + ' | UniMarket';

    // Swap "Loading..." for the real content
    statusEl.hidden = true;
    itemEl.hidden = false;
    showOwnerActions(listing);
    window.UniMarketDiscovery?.initItem(listing);
    const offerLink = document.getElementById('offer-link');
    const reserved = listing.status === 'reserved';
    document.getElementById('purchase-state').textContent = reserved ? 'Reserved — not currently available for new offers.' : 'Agree a price and arrange an in-person exchange. No payment is collected here.';
    offerLink.href = reserved ? '/transactions.html' : '/transactions.html?listing=' + encodeURIComponent(listing.id);
    offerLink.textContent = reserved ? 'View my transactions' : 'Make an offer / reserve';
  } catch (err) {
    // Network problem or the server is down
    showError('Unable to load this listing. Please try again.', true);
  }
}

// ---------- 4. Message seller ----------
messageBtn.addEventListener('click', () => {
  const id = new URLSearchParams(location.search).get('id');

  if (id) {
    window.location.href =
      '/messages.html?listing=' + encodeURIComponent(id);
  }
});

// ---------- 5. Seller ratings ----------
let ratingSellerId = null;
let pickedStars = 0;
let ratingBusy = false;

function starText(avg) {
  const full = Math.round(avg || 0);
  return '★'.repeat(full) + '☆'.repeat(5 - full);
}

function showPicked(n) {
  pickedStars = n;
  document.querySelectorAll('#star-pick button').forEach((b) => {
    const on = Number(b.dataset.stars) <= n;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(Number(b.dataset.stars) === n));
  });
}

async function loadRating(sellerId) {
  ratingSellerId = sellerId;
  try {
    const res = await fetch('/api/sellers/' + encodeURIComponent(sellerId) + '/rating', { credentials: 'same-origin' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);

    document.getElementById('stars-show').textContent = starText(data.average);
    document.getElementById('rating-summary').textContent = data.count
      ? data.average + ' · ' + data.count + (data.count === 1 ? ' rating' : ' ratings')
      : 'No ratings yet';

    // Comments
    const list = document.getElementById('rating-comments');
    list.replaceChildren();
    data.recent.forEach((r) => {
      const li = document.createElement('li');
      const who = document.createElement('b');
      who.textContent = r.rater_name + ' ' + '★'.repeat(r.stars) + ': ';
      li.append(who, document.createTextNode(r.comment));
      list.append(li);
    });

    // Only buyers with a completed exchange with this seller can rate.
    const form = document.getElementById('rate-form');
    form.hidden = !data.canRate;
    if (data.mine) {
      showPicked(data.mine.stars);
      document.getElementById('rate-comment').value = data.mine.comment || '';
    }
  } catch (e) {
    document.getElementById('rating-summary').textContent = 'Ratings unavailable';
  }
}

document.querySelectorAll('#star-pick button').forEach((b) => {
  b.addEventListener('click', () => showPicked(Number(b.dataset.stars)));
});

document.getElementById('rate-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = document.getElementById('rate-message');
  if (ratingBusy || e.currentTarget.hidden || !ratingSellerId) return;
  if (!pickedStars) { msg.textContent = 'Choose 1 to 5 stars first.'; document.querySelector('#star-pick button')?.focus(); return; }
  const form = e.currentTarget;
  const controls = [...form.querySelectorAll('button, input')];
  ratingBusy = true;
  form.setAttribute('aria-busy', 'true');
  controls.forEach(control => { control.disabled = true; });
  msg.textContent = 'Saving rating…';
  try {
    const res = await fetch('/api/sellers/' + encodeURIComponent(ratingSellerId) + '/rating', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ stars: pickedStars, comment: document.getElementById('rate-comment').value })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not save your rating.');
    msg.textContent = 'Thanks! Your rating is saved.';
    await loadRating(ratingSellerId);
  } catch (err) {
    msg.textContent = err.message || 'Unable to save your rating. Please try again.';
  } finally {
    ratingBusy = false;
    form.setAttribute('aria-busy', 'false');
    controls.forEach(control => { control.disabled = false; });
  }
});

// ---------- 6. Go! ----------
loadListing();