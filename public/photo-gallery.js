(function (root) {
  'use strict';
  const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  function swipeDirection(dx, dy) {
    return Math.abs(dx) >= 45 && Math.abs(dx) > Math.abs(dy) * 1.35 ? (dx < 0 ? 1 : -1) : 0;
  }
  function edgeZone(x, width) {
    if (!Number.isFinite(x) || !Number.isFinite(width) || width <= 0 || x < 0 || x > width) return '';
    const zone = Math.min(100, width * .22);
    return x <= zone ? 'left' : x >= width - zone ? 'right' : '';
  }
  function boundedView(view, image, stage) {
    const scale = clamp(view.scale, 1, 4);
    const maxX = Math.max(0, (image.width * scale - stage.width) / 2);
    const maxY = Math.max(0, (image.height * scale - stage.height) / 2);
    return { scale, x: maxX ? clamp(view.x, -maxX, maxX) : 0, y: maxY ? clamp(view.y, -maxY, maxY) : 0 };
  }
  function pinchView(start, from, to, ratio, centre) {
    const scale = clamp(start.scale * ratio, 1, 4);
    const factor = scale / start.scale;
    return { scale, x: to.x - centre.x - (from.x - centre.x - start.x) * factor,
      y: to.y - centre.y - (from.y - centre.y - start.y) * factor };
  }
  function photoSources(photos, fallback) {
    // Uploaded images are served by the listings router, not by a static uploads URL.
    const uploadedPhoto = /^\/api\/listings\/photo-files\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpg|png|webp)$/;
    const staticPhoto = /^\/(?:uploads|images)\/[a-zA-Z0-9_./-]+$/;
    const valid = url => typeof url === 'string' && !url.includes('..') && (uploadedPhoto.test(url) || staticPhoto.test(url));
    const urls = Array.isArray(photos) ? photos.map(p => typeof p === 'string' ? p : p?.url).filter(valid) : [];
    return (urls.length ? urls : valid(fallback) ? [fallback] : []).slice(0, 3).map(url => ({ url }));
  }
  function mount(box, photos, title) {
    photos = photoSources(photos);
    if (!box || !photos.length) return;
    const doc = box.ownerDocument;
    const make = (tag, cls, text) => {
      const el = doc.createElement(tag);
      el.className = cls;
      if (text) el.textContent = text;
      return el;
    };
    const button = (cls, label, symbol) => {
      const el = make('button', cls);
      el.type = 'button';
      el.setAttribute('aria-label', label);
      if (symbol) {
        const glyph = make('span', 'gallery-glyph', symbol);
        glyph.setAttribute('aria-hidden', 'true');
        el.append(glyph);
      }
      return el;
    };
    const preview = button('gallery-preview', 'View full photograph');
    const thumbnail = make('img', 'photo-img');
    thumbnail.draggable = false;
    preview.append(thumbnail);
    thumbnail.addEventListener('error', () => { if (!thumbnail.src.endsWith('/placeholder.svg')) thumbnail.src = '/placeholder.svg'; });
    const placeholder = box.querySelector('.photo-placeholder');
    if (placeholder) placeholder.replaceWith(preview);
    else box.append(preview);
    box.classList.add('gallery-host');
    let counter = box.querySelector('#photo-count');
    if (!counter) {
      counter = button('gallery-card-count', 'Show next photograph');
      counter.hidden = true;
      box.append(counter);
    }
    // The existing counter is retained as a keyboard-accessible next-photo control.
    const dialog = make('dialog', 'gallery-dialog');
    dialog.setAttribute('aria-label', 'Listing photographs');
    const header = make('div', 'gallery-header');
    const modalCount = make('span', 'gallery-modal-count');
    modalCount.setAttribute('aria-live', 'polite');
    const close = button('gallery-close', 'Close photograph viewer', '×');
    header.append(modalCount, close);
    const viewport = make('div', 'gallery-viewport');
    const stage = make('div', 'gallery-stage');
    const full = make('img', 'gallery-full');
    full.draggable = false;
    stage.append(full);
    viewport.append(stage);
    const hint = make('p', 'gallery-hint', 'Pinch to zoom. Drag to move a zoomed photograph.');
    dialog.append(header, viewport, hint);
    let index = 0;
    let view = { scale: 1, x: 0, y: 0 };
    const pointers = new Map();
    let gesture = null;
    let hadPinch = false;
    const observer = root.ResizeObserver ? new root.ResizeObserver(() => paint(view)) : null;
    function paint(next) {
      view = boundedView(next, { width: full.offsetWidth, height: full.offsetHeight },
        { width: stage.clientWidth, height: stage.clientHeight });
      full.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
      stage.classList.toggle('is-zoomed', view.scale > 1);
    }
    function reset() {
      pointers.clear(); gesture = null; hadPinch = false;
      paint({ scale: 1, x: 0, y: 0 });
    }
    function draw() {
      const label = `Photograph ${index + 1} of ${photos.length}`;
      thumbnail.src = photos[index].url;
      thumbnail.alt = `${title || 'Listing'} — ${label}`;
      preview.setAttribute('aria-label', `View full photograph, ${label}`);
      counter.textContent = `${index + 1} / ${photos.length}`;
      counter.setAttribute('aria-label', `${label}. Show next photograph`);
      modalCount.textContent = label;
      if (dialog.open) {
        full.src = photos[index].url;
        full.alt = thumbnail.alt;
      }
      reset();
    }
    function move(step) {
      if (photos.length < 2) return;
      index = (index + step + photos.length) % photos.length;
      draw();
    }
    function arrows(parent) {
      for (const [step, side, glyph] of [[-1, 'left', '‹'], [1, 'right', '›']]) {
        const arrow = button(`gallery-arrow gallery-arrow-${side}`, step < 0 ? 'Previous photograph' : 'Next photograph', glyph);
        arrow.addEventListener('click', () => move(step));
        parent.append(arrow);
      }
    }
    if (photos.length > 1) {
      arrows(box); arrows(viewport);
      // The modal reveals only the nearby desktop arrow. Touch is reserved for gestures.
      viewport.addEventListener('pointermove', e => {
        const rect = viewport.getBoundingClientRect();
        viewport.dataset.edge = e.pointerType === 'mouse' ? edgeZone(e.clientX - rect.left, rect.width) : '';
      });
      viewport.addEventListener('pointerleave', () => { viewport.dataset.edge = ''; });
      viewport.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse') viewport.dataset.edge = ''; }, true);
      counter.hidden = false;
      counter.addEventListener('click', () => move(1));
    }
    function keyNavigation(e) {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        if (photos.length < 2) return;
        e.preventDefault(); move(e.key === 'ArrowLeft' ? -1 : 1);
      }
    }
    box.addEventListener('keydown', keyNavigation);
    dialog.addEventListener('keydown', e => {
      if (['+', '=', '-', '0'].includes(e.key)) {
        e.preventDefault();
        paint({ ...view, scale: e.key === '0' ? 1 : view.scale * (e.key === '-' ? .8 : 1.25) });
      } else keyNavigation(e);
    });
    let start = null;
    let suppressClick = false;
    preview.addEventListener('pointerdown', e => {
      if (!e.isPrimary || e.pointerType === 'mouse') return;
      suppressClick = false;
      start = { id: e.pointerId, x: e.clientX, y: e.clientY };
      preview.setPointerCapture(e.pointerId);
    });
    preview.addEventListener('pointerup', e => {
      if (start?.id !== e.pointerId) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      start = null;
      suppressClick = Math.hypot(dx, dy) > 12;
      const step = swipeDirection(dx, dy);
      if (step) move(step);
    });
    preview.addEventListener('pointercancel', () => { start = null; suppressClick = true; });
    preview.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') suppressClick = false; });
    preview.addEventListener('click', e => {
      if (suppressClick && e.detail !== 0) { suppressClick = false; return; }
      suppressClick = false;
      if (dialog.open) return;
      doc.body.append(dialog);
      dialog.showModal();
      observer?.observe(stage);
      doc.documentElement.classList.add('gallery-open');
      draw(); close.focus();
    });
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      viewport.dataset.edge = '';
      observer?.disconnect(); reset(); dialog.remove(); doc.documentElement.classList.remove('gallery-open');
      if (preview.isConnected) preview.focus({ preventScroll: true });
    });
    function startGesture() {
      const [a, b] = pointers.values();
      if (!a) { gesture = null; return; }
      if (b) {
        hadPinch = true;
        gesture = { kind: 'pinch', view: { ...view }, mid: midpoint(a, b), distance: Math.max(1, distance(a, b)) };
      } else {
        gesture = { kind: view.scale > 1 || hadPinch ? 'pan' : 'swipe', start: a, view: { ...view } };
      }
    }
    stage.addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (pointers.size >= 2) return;
      if (!pointers.size) hadPinch = false;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      stage.setPointerCapture(e.pointerId);
      startGesture();
    });
    stage.addEventListener('pointermove', e => {
      if (!pointers.has(e.pointerId) || !gesture) return;
      const point = { x: e.clientX, y: e.clientY };
      pointers.set(e.pointerId, point);
      if (gesture.kind === 'pinch') {
        const [a, b] = pointers.values();
        const rect = stage.getBoundingClientRect();
        paint(pinchView(gesture.view, gesture.mid, midpoint(a, b), distance(a, b) / gesture.distance,
          { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }));
      } else if (gesture.kind === 'pan') {
        paint({ ...gesture.view, x: gesture.view.x + point.x - gesture.start.x, y: gesture.view.y + point.y - gesture.start.y });
      }
    });
    function endGesture(e, cancelled) {
      if (!pointers.has(e.pointerId)) return;
      const prior = gesture;
      pointers.delete(e.pointerId);
      if (!pointers.size && !cancelled && !hadPinch && prior?.kind === 'swipe') {
        const step = swipeDirection(e.clientX - prior.start.x, e.clientY - prior.start.y);
        if (step) move(step);
      }
      startGesture();
    }
    stage.addEventListener('pointerup', e => endGesture(e, false));
    stage.addEventListener('pointercancel', e => endGesture(e, true));
    stage.addEventListener('lostpointercapture', e => endGesture(e, true));
    full.addEventListener('load', () => paint(view));
    full.addEventListener('error', () => { if (!full.src.endsWith('/placeholder.svg')) full.src = '/placeholder.svg'; });
    draw();
  }
  const api = { mount, photoSources, swipeDirection, edgeZone, boundedView, pinchView };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.UniMarketPhotoGallery = api;
})(typeof window === 'undefined' ? globalThis : window);
