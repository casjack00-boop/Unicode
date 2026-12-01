
const searchInput = document.getElementById('searchInput');
const results = document.getElementById('listingResults');
const count = document.getElementById('resultCount');
const errorMessage = document.getElementById('errorMessage');
const filters = document.getElementById('filters');
const textbookFilters = document.getElementById('textbookFilters');

const department = document.getElementById('department');
const course = document.getElementById('course');
const edition = document.getElementById('edition');
const minPrice = document.getElementById('minPrice');
const maxPrice = document.getElementById('maxPrice');
const sortSelect = document.getElementById('sortSelect');
const conditionFilter = document.getElementById('conditionFilter');
const housingFilter = document.getElementById('housingFilter');

let category = 'all';
let requestNumber = 0;
let searchTimer;
let listingRequest;
const retryListings = document.getElementById('retryListings');
const priceError = document.getElementById('price-error');

const labels = {
  new: 'New',
  like_new: 'Like new',
  good: 'Good',
  fair: 'Fair'
};

const housingLabels = {
  on_campus: 'On campus',
  off_campus: 'Off campus'
};

function createElement(tag, className, value) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (value !== undefined) element.textContent = value;
  return element;
}

// 6000 -> "$60", 2550 -> "$25.50", 0 -> "Free"
function formatPrice(cents) {
  if (cents === 0) return 'Free';
  const dollars = cents / 100;
  return '$' + (Number.isInteger(dollars) ? dollars : dollars.toFixed(2));
}


function renderListings(listings) {
  results.replaceChildren();

  if (!listings.length) {
    results.appendChild(createElement('p', 'empty', 'No matching listings found.'));
    return;
  }

  const saveControls = [];
  listings.forEach(item => {
    const wrapper = createElement('article', 'listing-tile');
    const card = createElement('div', 'card');
    const itemUrl = `/item.html?id=${encodeURIComponent(item.id)}`;

    // Browse shows one cover image. Only the item page mounts an interactive gallery.
    const photo = createElement('a', 'card-photo');
    photo.href = itemUrl;
    photo.setAttribute('aria-label', 'View listing: ' + item.title);
    const sources = window.UniMarketPhotoGallery.photoSources(item.photo_urls, item.photo_url);
    const showPlaceholder = () => photo.replaceChildren(createElement('span', 'listing-photo-placeholder', 'No photo'));
    if (sources.length) {
      const img = createElement('img');
      img.src = sources[0].url;
      img.alt = '';
      img.loading = 'lazy';
      img.addEventListener('error', showPlaceholder, { once: true });
      photo.appendChild(img);
    } else {
      showPlaceholder();
    }

    // Price, title, and one small details line
    const body = createElement('a', 'card-body');
    body.href = itemUrl;
    body.setAttribute('aria-label', 'View listing: ' + item.title);
    body.appendChild(createElement('span', 'card-price', formatPrice(item.price_cents)));
    body.appendChild(createElement('span', 'card-title', item.title));

    const meta = [labels[item.condition] || item.condition];
    if (item.category === 'textbooks') {
      const courseText = [item.department, item.course_number].filter(Boolean).join(' ');
      if (courseText) meta.push(courseText);
    }
    if (housingLabels[item.seller_housing]) meta.push(housingLabels[item.seller_housing]);
    body.appendChild(createElement('span', 'card-meta', meta.join(' · ')));

    card.appendChild(photo);
    card.appendChild(body);
    const heart = createElement('button', 'wishlist-heart');
    heart.type = 'button';
    heart.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7-4.4-9-9a4.8 4.8 0 0 1 9-3 4.8 4.8 0 0 1 9 3c-2 4.6-9 9-9 9z"/></svg>';
    heart.disabled = true;
    heart.setAttribute('aria-pressed', 'false');
    heart.setAttribute('aria-label', 'Save ' + item.title);
    wrapper.append(card, heart);
    results.appendChild(wrapper);
    saveControls.push({ listing: item, button: heart });
  });
  window.UniMarketDiscovery?.initBrowse(saveControls);
}

// Match the API's decimal syntax and upper bound; blank and zero are valid.
function validatePrices() {
  const valid = field => !field.validity?.badInput && (field.value === '' ||
    (/^\d+(?:\.\d{1,2})?$/.test(field.value) && Number(field.value) <= 10000));
  let minInvalid = !valid(minPrice), maxInvalid = !valid(maxPrice);
  let message = minInvalid || maxInvalid ? 'Enter a price from $0 to $10,000 with up to two decimal places.' : '';
  if (!message && minPrice.value !== '' && maxPrice.value !== '' && Number(minPrice.value) > Number(maxPrice.value)) {
    minInvalid = maxInvalid = true;
    message = 'Minimum price cannot exceed maximum price.';
  }
  minPrice.setAttribute('aria-invalid', String(minInvalid));
  maxPrice.setAttribute('aria-invalid', String(maxInvalid));
  priceError.textContent = message;
  priceError.hidden = !message;
  return !message;
}

function invalidateSearch() {
  requestNumber++;
  listingRequest?.abort();
  listingRequest = undefined;
}

async function loadListings() {
  clearTimeout(searchTimer);
  invalidateSearch();
  const currentRequest = requestNumber;
  retryListings.hidden = true;
  errorMessage.hidden = true;
  if (!validatePrices()) {
    count.textContent = 'Check price filters';
    results.replaceChildren();
    results.setAttribute('aria-busy', 'false');
    window.UniMarketDiscovery?.showPersonalRecommendations(false);
    return;
  }
  const params = new URLSearchParams({
    search: searchInput.value.trim(),
    category,
    sort: sortSelect.value
  });
  if (category === 'textbooks') {
    if (department.value) params.set('department', department.value);
    if (course.value) params.set('course', course.value);
    if (edition.value) params.set('edition', edition.value);
  }
  if (conditionFilter.value) params.set('condition', conditionFilter.value);
  if (housingFilter.value) params.set('housing', housingFilter.value);
  if (minPrice.value) params.set('minPrice', minPrice.value);
  if (maxPrice.value) params.set('maxPrice', maxPrice.value);
  window.UniMarketDiscovery?.showPersonalRecommendations(category === 'all' && sortSelect.value === 'recommended' &&
    !searchInput.value.trim() && !conditionFilter.value && !housingFilter.value && !minPrice.value && !maxPrice.value);
  count.textContent = 'Loading...';
  results.setAttribute('aria-busy', 'true');
  results.replaceChildren();
  const controller = new AbortController();
  listingRequest = controller;
  try {
    const response = await fetch(`/api/listings?${params}`, { signal: controller.signal });
    const data = await response.json();
    if (!response.ok || !Array.isArray(data)) throw new Error('Search unavailable');
    if (currentRequest !== requestNumber) return;
    count.textContent = `${data.length} ${data.length === 1 ? 'result' : 'results'}`;
    renderListings(data);
  } catch (_) {
    if (currentRequest !== requestNumber) return;
    count.textContent = 'Search unavailable';
    results.replaceChildren();
    errorMessage.textContent = 'Unable to load listings. Please try again.';
    errorMessage.hidden = false;
    retryListings.hidden = false;
  } finally {
    if (currentRequest === requestNumber) {
      listingRequest = undefined;
      results.setAttribute('aria-busy', 'false');
    }
  }
}

async function loadFilterOptions() {
  try {
    const response = await fetch('/api/listings/filters');
    if (!response.ok) throw new Error('Could not load filters');

    const data = await response.json();

    const fields = [
      [department, data.departments],
      [course, data.courses],
      [edition, data.editions]
    ];

    fields.forEach(([select, values]) => {
      values.forEach(value => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = value;
        select.appendChild(option);
      });
    });
  } catch (error) {
    console.error('Filter options unavailable:', error);
  }
}

document.querySelectorAll('.chip').forEach(button => {
  button.addEventListener('click', () => {
    category = button.dataset.category;

    document.querySelectorAll('.chip').forEach(b => {
      b.classList.toggle('active', b === button);
      b.setAttribute('aria-pressed', String(b === button));
    });

    textbookFilters.hidden = category !== 'textbooks';
    loadListings();
  });
});

document.getElementById('filterToggle').addEventListener('click', event => {
  filters.hidden = !filters.hidden;
  event.currentTarget.setAttribute('aria-expanded', String(!filters.hidden));
});

document.getElementById('clearFilters').addEventListener('click', () => {
  department.value = '';
  course.value = '';
  edition.value = '';
  minPrice.value = '';
  maxPrice.value = '';
  conditionFilter.value = '';
  housingFilter.value = '';
  loadListings();
});

searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  invalidateSearch();
  results.setAttribute('aria-busy', 'true');
  searchTimer = setTimeout(loadListings, 250);
});

[department, course, edition, minPrice, maxPrice, sortSelect, conditionFilter, housingFilter]
  .forEach(control => control.addEventListener('change', loadListings));

retryListings.addEventListener('click', () => { searchInput.focus(); loadListings(); });

loadFilterOptions();
loadListings();
window.addEventListener('pageshow', event => { if (event.persisted) loadListings(); });

// Open the alert form with the current keyword, category and maximum price.
document.getElementById('save-search-alert').addEventListener('click', () => {
  const params = new URLSearchParams({term: searchInput.value.trim(), category, max: maxPrice.value});
  location.href = '/notifications.html?' + params.toString();
});
