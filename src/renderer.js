const state = { source: '', destination: '', images: [], selected: new Set(), staged: new Set(), stagedImages: new Map(), copied: new Set(), exifCache: new Map(), filter: 'all', query: '', copying: false, previewPath: null };
const $ = (id) => document.getElementById(id);
const gallery = $('gallery');
const previewDialog = $('preview-dialog');
let exifRequest = 0;
let suppressCardClickUntil = 0;
const thumbnailCache = new Map();
let thumbnailObserver = null;
let rememberedSourceFolder = '';
try { rememberedSourceFolder = window.localStorage.getItem('afilm-viewer-last-source') || ''; } catch {}
const formatSize = (bytes) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
const displayPath = (path) => path ? path.replaceAll('\\', '/') : '';

function resetCopyButton() {
  $('copy-button-label').textContent = 'COPY SELECTED FILES';
  $('copy-selected').classList.remove('copy-complete');
  $('copy-selected').setAttribute('aria-label', 'Copy selected files');
}

function togglePreviewSelection() {
  const imagePath = state.previewPath;
  if (!imagePath || state.copying) return;
  if (state.staged.has(imagePath)) removeSelectedImage(imagePath);
  else stageImages([imagePath]);
  updatePreview();
}

function removeSelectedImage(imagePath) {
  state.staged.delete(imagePath);
  state.stagedImages.delete(imagePath);
  state.selected.delete(imagePath);
  const card = [...gallery.querySelectorAll('.image-card')].find((item) => item.dataset.imagePath === imagePath);
  card?.classList.remove('staged', 'selected');
  card?.setAttribute('aria-pressed', 'false');
  resetCopyButton();
  syncSelectionUi();
  renderQueue();
  if (state.filter === 'selected' && card) {
    card.remove();
    if (!gallery.querySelector('.image-card')) render();
  }
}

function syncSelectionUi(shown = state.images.filter((image) => image.name.toLowerCase().includes(state.query.toLowerCase()) && (state.filter === 'all' || state.selected.has(image.path)))) {
  $('visible-count').textContent = `${state.selected.size} of ${state.images.length}`;
  $('visible-count').classList.toggle('has-selection', state.selected.size > 0);
  $('filter-count').textContent = state.selected.size;
  $('staged-count').textContent = `${state.staged.size} selected`;
  $('clear-staged').disabled = !state.staged.size || state.copying;
  const canCopy = Boolean(state.staged.size && state.destination && !state.copying);
  $('copy-selected').disabled = !canCopy;
  $('copy-selected').classList.toggle('copy-ready', canCopy);
}

function getPreviewCandidates() {
  return state.images;
}

function render() {
  const activeImagePath = document.activeElement?.dataset?.imagePath;
  const shown = state.images.filter((image) => image.name.toLowerCase().includes(state.query.toLowerCase()) && (state.filter === 'all' || state.selected.has(image.path)));
  $('source-path').textContent = state.source ? displayPath(state.source) : 'Choose a folder to get started';
  $('destination-path').textContent = state.destination ? displayPath(state.destination) : 'No destination selected';
  syncSelectionUi(shown);
  renderQueue();
  $('search').disabled = !state.images.length;

  if (state.copying) $('selection-hint').textContent = 'Copying your selected images…';
  else if (!state.source) $('selection-hint').textContent = 'Choose a source folder to see your images.';
  else if (!state.images.length) $('selection-hint').textContent = 'No supported images found in this folder.';
  else $('selection-hint').textContent = 'Drag photos to the destination or select them full size. Browse other source folders to add more; your destination list stays.';

  if (thumbnailObserver) thumbnailObserver.disconnect();
  gallery.replaceChildren();
  if (!shown.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const icon = document.createElement('div'); icon.className = 'empty-icon'; icon.textContent = state.source ? '⌕' : '▧';
    const title = document.createElement('strong');
    title.textContent = state.source ? (state.images.length ? 'No matching images' : 'This folder looks empty') : 'Start with a source folder';
    const detail = document.createElement('span');
    detail.textContent = state.source ? (state.images.length ? 'Try another search or view all images.' : 'JPG, PNG, GIF, BMP, WebP, and Canon CR3 are supported.') : 'Choose a source folder to see your image thumbnails.';
    empty.append(icon, title, detail);
    if (!state.source) {
      const choose = document.createElement('button');
      choose.className = 'button secondary column-picker';
      choose.type = 'button';
      choose.textContent = 'Choose source folder';
      choose.addEventListener('click', () => $('choose-source').click());
      empty.append(choose);
    }
    gallery.append(empty); return;
  }

  shown.forEach((image) => {
    const card = document.createElement('button');
    card.className = `image-card${state.selected.has(image.path) ? ' selected' : ''}`;
    if (state.staged.has(image.path)) card.classList.add('staged');
    card.type = 'button'; card.setAttribute('aria-pressed', String(state.selected.has(image.path)));
    card.dataset.imagePath = image.path;
    card.setAttribute('aria-keyshortcuts', 'Enter Space');
    card.title = `${image.name} · ${formatSize(image.size)}`;
    card.draggable = true;
    card.addEventListener('dragstart', (event) => {
      if (state.copying) { event.preventDefault(); return; }
      event.dataTransfer.setData('text/plain', image.path);
      event.dataTransfer.effectAllowed = 'copy';
      card.classList.add('dragging');
    });
    card.addEventListener('dragend', () => {
      card.classList.remove('dragging');
      suppressCardClickUntil = Date.now() + 400;
    });
    const preview = document.createElement('div'); preview.className = 'image-preview';
    const img = document.createElement('img'); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
    img.dataset.imagePath = image.path;
    img.dataset.originalUrl = image.url;
    img.dataset.isRaw = String(image.raw);
    img.onload = () => applyThumbnailOrientation(img);
    img.onerror = () => { preview.textContent = 'Preview unavailable'; preview.style.color = '#9095a6'; preview.style.fontSize = '10px'; };
    preview.append(img);
    const meta = document.createElement('div'); meta.className = 'image-meta';
    const name = document.createElement('div'); name.className = 'image-name'; name.textContent = image.name;
    const size = document.createElement('div'); size.className = 'image-size'; size.textContent = formatSize(image.size);
    meta.append(name, size);
    card.append(preview, meta);
    if (state.copied.has(image.path)) appendCopiedBadge(card);
    if (state.staged.has(image.path)) {
      const queued = document.createElement('span');
      queued.className = 'queued-badge';
      queued.textContent = 'SELECTED';
      card.append(queued);
    }
    card.addEventListener('click', () => {
      if (!state.copying && Date.now() >= suppressCardClickUntil) openPreview(image);
    });
    card.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        if (!state.copying) openPreview(image);
      } else if (event.key === ' ') {
        event.preventDefault();
        if (!state.copying) openPreview(image);
      }
    });
    gallery.append(card);
    if (thumbnailObserver) thumbnailObserver.observe(img);
    else loadThumbnail(img);
  });
  if (activeImagePath) {
    const focusedCard = [...gallery.querySelectorAll('.image-card')].find((card) => card.dataset.imagePath === activeImagePath);
    focusedCard?.focus();
  }
}

function stageImages(paths) {
  if (state.copying) return;
  for (const imagePath of paths) {
    const image = state.images.find((item) => item.path === imagePath);
    if (image) {
      state.staged.add(imagePath);
      state.stagedImages.set(imagePath, image);
      state.selected.add(imagePath);
    }
  }
  gallery.querySelectorAll('.image-card').forEach((card) => {
    const selected = state.staged.has(card.dataset.imagePath);
    card.classList.toggle('staged', selected);
    card.classList.toggle('selected', selected);
    card.setAttribute('aria-pressed', String(selected));
  });
  resetCopyButton();
  syncSelectionUi();
  renderQueue();
}

function renderQueue() {
  const queue = $('destination-queue');
  queue.replaceChildren();
  const stagedImages = [...state.staged].map((imagePath) => state.stagedImages.get(imagePath)).filter(Boolean);
  $('destination-footer-text').textContent = `${stagedImages.length} image${stagedImages.length === 1 ? '' : 's'} selected.`;
  $('destination-drop-hint').textContent = state.destination
    ? 'Drag photos here, or select them in the full-size viewer.'
    : 'Choose a destination folder, then add photos from one or more source folders. Dropping a photo will open the folder picker if needed.';
  if (!stagedImages.length) {
    const empty = document.createElement('div');
    empty.className = 'destination-empty';
    empty.textContent = state.destination ? 'Selected photos from your source folders will collect here.' : '';
    if (!state.destination) {
      const choose = document.createElement('button');
      choose.className = 'button secondary column-picker';
      choose.type = 'button';
      choose.textContent = 'Choose destination folder';
      choose.addEventListener('click', () => $('choose-destination').click());
      empty.append(choose);
    }
    queue.append(empty);
    return;
  }
  for (const image of stagedImages) {
    const card = document.createElement('article');
    card.className = 'staged-card';
    const preview = document.createElement('div');
    preview.className = 'image-preview';
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.dataset.imagePath = image.path;
    img.dataset.isRaw = String(image.raw);
    img.dataset.originalUrl = image.url;
    img.onload = () => applyThumbnailOrientation(img);
    preview.append(img);
    const copy = document.createElement('div');
    copy.className = 'staged-card-copy';
    const name = document.createElement('div');
    name.className = 'staged-card-name';
    name.textContent = image.name;
    name.title = image.name;
    const size = document.createElement('div');
    size.className = 'staged-card-size';
    size.textContent = formatSize(image.size);
    copy.append(name, size);
    const remove = document.createElement('button');
    remove.className = 'staged-remove';
    remove.type = 'button';
    remove.setAttribute('aria-label', `Remove ${image.name} from destination list`);
    remove.textContent = '×';
    remove.addEventListener('click', () => removeSelectedImage(image.path));
    card.append(preview, copy, remove);
    queue.append(card);
    loadThumbnail(img);
  }
}

async function loadThumbnail(img) {
  const imagePath = img.dataset.imagePath;
  if (!imagePath) return;
  if (!thumbnailCache.has(imagePath)) {
    const pending = window.imagePicker.getThumbnail(imagePath)
      .then((result) => result && typeof result === 'object' ? result : { src: result || (img.dataset.isRaw === 'true' ? '' : img.dataset.originalUrl), orientation: 1 })
      .catch(() => ({ src: img.dataset.isRaw === 'true' ? '' : img.dataset.originalUrl, orientation: 1 }));
    thumbnailCache.set(imagePath, pending);
  }
  const preview = await thumbnailCache.get(imagePath);
  if (img.isConnected && preview?.src) {
    img.dataset.orientation = String(preview.orientation || 1);
    img.src = preview.src;
    applyThumbnailOrientation(img);
  } else if (img.isConnected && !preview?.src) {
    const preview = img.parentElement;
    preview.textContent = 'RAW preview unavailable';
    preview.style.color = '#9095a6';
    preview.style.fontSize = '10px';
  }
}

function orientationSwapsSides(orientation) {
  return [5, 6, 7, 8].includes(Number(orientation));
}

function applyThumbnailOrientation(img) {
  const orientation = Number(img.dataset.orientation) || 1;
  const swapped = orientationSwapsSides(orientation);
  img.classList.toggle('orientation-rotated', swapped);
  img.classList.toggle('orientation-left', orientation === 5 || orientation === 8);
  img.classList.toggle('orientation-mirror', orientation === 2 || orientation === 4 || orientation === 5 || orientation === 7);
  const isLandscape = (img.naturalWidth >= img.naturalHeight) !== swapped;
  img.classList.toggle('fills-frame', isLandscape);
}

function appendCopiedBadge(card) {
  if (card.querySelector('.copied-badge')) return;
  const badge = document.createElement('span');
  badge.className = 'copied-badge';
  badge.textContent = 'COPIED';
  card.append(badge);
}

function syncCopiedBadges() {
  gallery.querySelectorAll('.image-card').forEach((card) => {
    const imagePath = card.dataset.imagePath;
    const badge = card.querySelector('.copied-badge');
    if (state.copied.has(imagePath)) appendCopiedBadge(card);
    else badge?.remove();
  });
}

let copiedStatusRequest = 0;
async function refreshCopiedStatus() {
  const request = ++copiedStatusRequest;
  const source = state.source;
  const destination = state.destination;
  state.copied.clear();
  syncCopiedBadges();
  if (!source || !destination || !state.images.length) return;
  try {
    const paths = await window.imagePicker.getCopiedStatus(state.images.map((image) => image.path), destination);
    if (request !== copiedStatusRequest || source !== state.source || destination !== state.destination) return;
    state.copied = new Set(paths);
    syncCopiedBadges();
  } catch {}
}

thumbnailObserver = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    thumbnailObserver.unobserve(entry.target);
    loadThumbnail(entry.target);
  }
}, { root: gallery, rootMargin: '240px' });

function updatePreview() {
  const image = state.images.find((item) => item.path === state.previewPath);
  if (!image) return;
  $('preview-name').textContent = image.name;
  const index = state.images.findIndex((item) => item.path === image.path);
  $('preview-details').textContent = `${formatSize(image.size)} · ${index + 1} of ${state.images.length}`;
  loadFullPreview(image);
  loadPreviewExif(image);
  const selected = state.selected.has(image.path);
  $('preview-select-label').textContent = selected ? 'IMAGE SELECTED' : 'SELECT FOR COPYING';
  $('preview-select').setAttribute('aria-pressed', String(selected));
  const candidates = getPreviewCandidates();
  $('preview-previous').disabled = index <= 0;
  $('preview-next').disabled = index >= candidates.length - 1;
}

let fullPreviewRequest = 0;
async function loadFullPreview(image) {
  const request = ++fullPreviewRequest;
  const img = $('preview-image');
  const status = $('preview-state');
  img.alt = image.name;
  if (!image.raw) {
    status.hidden = true;
    img.classList.remove('orientation-rotated', 'orientation-left', 'orientation-mirror');
    img.src = image.url;
    return;
  }
  status.hidden = false;
  status.textContent = 'Loading CR3 preview…';
  img.onload = () => { status.hidden = true; };
  img.removeAttribute('src');
  try {
    const preview = await window.imagePicker.getRawPreview(image.path);
    if (request !== fullPreviewRequest || state.previewPath !== image.path) return;
    if (preview?.src) {
      const orientation = Number(preview.orientation) || 1;
      img.classList.toggle('orientation-rotated', orientationSwapsSides(orientation));
      img.classList.toggle('orientation-left', orientation === 5 || orientation === 8);
      img.classList.toggle('orientation-mirror', orientation === 2 || orientation === 4 || orientation === 5 || orientation === 7);
      img.src = preview.src;
    }
    else status.textContent = 'CR3 preview unavailable';
  } catch {
    if (request === fullPreviewRequest && state.previewPath === image.path) status.textContent = 'CR3 preview unavailable';
  }
}

async function loadPreviewExif(image) {
  const request = ++exifRequest;
  const panel = $('preview-exif');
  panel.textContent = 'Loading photo details…';
  try {
    let tags;
    if (state.exifCache.has(image.path)) {
      tags = await state.exifCache.get(image.path);
    } else {
      const pending = window.imagePicker.getExif(image.path);
      state.exifCache.set(image.path, pending);
      tags = await pending;
      state.exifCache.set(image.path, tags);
    }
    if (request !== exifRequest || state.previewPath !== image.path) return;
    if (!tags || !Object.keys(tags).length) {
      panel.textContent = 'No EXIF data available';
      return;
    }
    const fields = [
      ['Camera', [tags.Make, tags.Model].filter(Boolean).join(' ')],
      ['Lens', tags.LensModel],
      ['Captured', tags.DateTimeOriginal || tags.CreateDate],
      ['Shutter speed', tags.ExposureTime ? formatShutterSpeed(tags.ExposureTime) : null],
      ['Aperture', tags.FNumber ? `f/${tags.FNumber}` : null],
      ['ISO', tags.ISO ? `ISO ${tags.ISO}` : null],
      ['Focal length', tags.FocalLength ? `${tags.FocalLength} mm` : null],
      ['Dimensions', tags.ImageWidth && tags.ImageHeight ? `${tags.ImageWidth} × ${tags.ImageHeight}` : null]
    ].filter(([, value]) => value !== undefined && value !== null && value !== '');
    if (!fields.length) {
      panel.textContent = 'No EXIF data available';
      return;
    }
    panel.replaceChildren(...fields.map(([label, value]) => {
      const item = document.createElement('span');
      item.className = 'exif-item';
      const name = document.createElement('strong');
      name.textContent = `${label}: `;
      item.append(name, document.createTextNode(String(value)));
      return item;
    }));
  } catch {
    state.exifCache.set(image.path, null);
    if (request === exifRequest && state.previewPath === image.path) panel.textContent = 'No EXIF data available';
  }
}

function formatShutterSpeed(value) {
  const fraction = /^(\d+)\s*\/\s*(\d+)$/.exec(String(value).trim());
  if (fraction) return `${fraction[1]}/${fraction[2]} s`;
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return String(value);
  if (seconds < 1) return `1/${Math.round(1 / seconds)} s`;
  return `${Number(seconds.toFixed(2))} s`;
}

function openPreview(image) {
  state.previewPath = image.path;
  updatePreview();
  if (!previewDialog.open) previewDialog.showModal();
}

function movePreview(direction) {
  const candidates = getPreviewCandidates();
  if (!candidates.length) return;
  const currentIndex = candidates.findIndex((image) => image.path === state.previewPath);
  const nextIndex = currentIndex + direction;
  if (nextIndex < 0 || nextIndex >= candidates.length) return;
  state.previewPath = candidates[nextIndex].path;
  updatePreview();
}

function closePreview() {
  const returnPath = state.previewPath;
  state.previewPath = null;
  if (previewDialog.open) previewDialog.close();
  requestAnimationFrame(() => {
    const cards = [...gallery.querySelectorAll('.image-card')];
    const returnCard = cards.find((card) => card.dataset.imagePath === returnPath) || cards[0];
    returnCard?.focus();
  });
}

$('close-preview').addEventListener('click', closePreview);
$('preview-select').addEventListener('click', () => {
  togglePreviewSelection();
});
$('preview-previous').addEventListener('click', () => movePreview(-1));
$('preview-next').addEventListener('click', () => movePreview(1));
previewDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  closePreview();
});
previewDialog.addEventListener('click', (event) => {
  if (event.target === previewDialog) closePreview();
});
document.addEventListener('keydown', (event) => {
  if (!previewDialog.open) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    closePreview();
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault();
    movePreview(-1);
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    movePreview(1);
  } else if (event.key === 'Enter') {
    event.preventDefault();
    togglePreviewSelection();
  } else if (event.key === ' ') {
    event.preventDefault();
  }
}, true);

$('choose-source').addEventListener('click', async () => {
  const folder = await window.imagePicker.chooseFolder('Choose a source folder', state.source || rememberedSourceFolder);
  if (!folder) return;
  rememberedSourceFolder = folder;
  try { window.localStorage.setItem('afilm-viewer-last-source', folder); } catch {}
  state.source = folder;
  state.images = [];
  state.selected.clear();
  state.previewPath = null;
  $('copy-message').textContent = 'Loading images…';
  resetCopyButton();
  render();
  try {
    state.images = await window.imagePicker.listImages(folder);
    for (const image of state.images) {
      if (state.staged.has(image.path)) {
        state.selected.add(image.path);
        state.stagedImages.set(image.path, image);
      }
    }
    $('copy-message').textContent = state.images.length ? `${state.images.length} images ready` : 'No supported images found';
  } catch (error) {
    $('copy-message').textContent = error.message || 'Could not read that folder';
  }
  render();
  refreshCopiedStatus();
});

async function chooseDestinationFolder() {
  const folder = await window.imagePicker.chooseFolder('Choose a destination folder');
  if (!folder) return '';
  state.destination = folder;
  resetCopyButton();
  render();
  refreshCopiedStatus();
  return folder;
}

$('choose-destination').addEventListener('click', chooseDestinationFolder);

const destinationDropzone = $('destination-dropzone');
const destinationQueue = $('destination-queue');
function allowDestinationDrop(event) {
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
  destinationDropzone.classList.add('drag-over');
}
async function acceptDestinationDrop(event) {
  event.preventDefault();
  destinationDropzone.classList.remove('drag-over');
  const imagePath = event.dataTransfer.getData('text/plain');
  if (!imagePath) return;
  if (!state.destination) {
    $('copy-message').textContent = 'Ready to copy your selected photos.';
    const folder = await chooseDestinationFolder();
    if (!folder) {
      $('copy-message').textContent = 'No destination selected. Choose one, then drop the photo again.';
      return;
    }
  }
  stageImages([imagePath]);
  $('copy-message').textContent = 'Ready to copy your selected photos.';
}
destinationDropzone.addEventListener('dragover', (event) => {
  allowDestinationDrop(event);
});
destinationDropzone.addEventListener('dragleave', (event) => {
  if (!destinationDropzone.contains(event.relatedTarget)) destinationDropzone.classList.remove('drag-over');
});
destinationDropzone.addEventListener('drop', acceptDestinationDrop);
destinationQueue.addEventListener('dragover', allowDestinationDrop);
destinationQueue.addEventListener('drop', (event) => {
  event.stopPropagation();
  acceptDestinationDrop(event);
});
$('search').addEventListener('input', (event) => { state.query = event.target.value.trim(); render(); });
document.querySelectorAll('.view-button').forEach((button) => button.addEventListener('click', () => {
  state.filter = button.dataset.filter;
  document.querySelectorAll('.view-button').forEach((item) => { const active = item === button; item.classList.toggle('active', active); item.setAttribute('aria-pressed', String(active)); });
  render();
}));
$('clear-staged').addEventListener('click', () => {
  if (state.copying) return;
  state.staged.clear();
  state.stagedImages.clear();
  state.selected.clear();
  resetCopyButton();
  syncSelectionUi();
  renderQueue();
});

$('tile-size').addEventListener('change', (event) => {
  const size = Number(event.currentTarget.value);
  gallery.style.setProperty('--tile-size', `${size}px`);
});

function applyTheme(dark) {
  document.documentElement.classList.toggle('dark-mode', dark);
  document.body.classList.toggle('dark-mode', dark);
  $('theme-toggle').textContent = dark ? 'Light mode' : 'Dark mode';
  $('theme-toggle').setAttribute('aria-pressed', String(dark));
  try { window.localStorage.setItem('afilm-viewer-theme', dark ? 'dark' : 'light'); } catch {}
}

$('theme-toggle').addEventListener('click', () => {
  applyTheme(!document.body.classList.contains('dark-mode'));
});

const aboutDialog = $('about-dialog');
$('about-button').addEventListener('click', async () => {
  try {
    $('about-version').textContent = `Version ${await window.imagePicker.getAppVersion()}`;
  } catch {
    $('about-version').textContent = 'Version unavailable';
  }
  aboutDialog.showModal();
});
$('close-about').addEventListener('click', () => aboutDialog.close());
aboutDialog.addEventListener('click', (event) => {
  if (event.target === aboutDialog) aboutDialog.close();
});
let darkModeSaved = false;
try { darkModeSaved = window.localStorage.getItem('afilm-viewer-theme') === 'dark'; } catch {}
applyTheme(darkModeSaved);

window.imagePicker.onCopyProgress(({ completed, total, current }) => {
  $('progress-fill').style.width = `${Math.round(completed / total * 100)}%`;
  $('copy-message').textContent = `Copying ${completed} of ${total} · ${current}`;
});

$('copy-selected').addEventListener('click', async () => {
  if (!state.staged.size || !state.destination || state.copying) return;
  const destinationIsSource = [...state.stagedImages.values()].some((image) => displayPath(image.folder).toLowerCase() === displayPath(state.destination).toLowerCase());
  if (destinationIsSource) {
    $('copy-message').textContent = 'Choose a different destination folder.';
    return;
  }
  document.querySelector('input[name="copy-mode"][value="original"]').checked = true;
  const count = state.staged.size;
  $('copy-options-title').textContent = `${count} photo${count === 1 ? '' : 's'} selected`;
  $('copy-options-dialog').showModal();
});

$('confirm-copy-options').addEventListener('click', async (event) => {
  event.preventDefault();
  const copyMode = document.querySelector('input[name="copy-mode"]:checked')?.value || 'original';
  $('copy-options-dialog').close('continue');
  await runCopy(copyMode);
});

async function runCopy(copyMode) {
  state.copying = true;
  let completionSummary = '';
  $('progress-fill').style.width = '0%';
  $('copy-message').textContent = 'Starting copy…';
  $('selection-hint').textContent = 'Copying your selected images…';
  gallery.setAttribute('aria-busy', 'true');
  syncSelectionUi();
  resetCopyButton();
  try {
    const results = await window.imagePicker.copyImages([...state.staged], state.destination, copyMode);
    const copied = results.filter((item) => item.ok && item.copied).length;
    const skipped = results.filter((item) => item.ok && item.skipped).length;
    const failed = results.filter((item) => !item.ok).length;
    const converted = results.filter((item) => item.ok && item.converted && item.copied).length;
    const copiedUnchanged = results.filter((item) => item.ok && item.copied && !item.converted).length;
    results.filter((item) => item.ok && item.sourcePath).forEach((item) => state.copied.add(item.sourcePath));
    results.filter((item) => item.ok && item.sourcePath).forEach((item) => {
      state.staged.delete(item.sourcePath);
      state.stagedImages.delete(item.sourcePath);
      state.selected.delete(item.sourcePath);
    });
    syncCopiedBadges();
    $('progress-fill').style.width = '100%';
    const overLimit = results.filter((item) => item.ok && item.webOverLimit).length;
    const sizeNotice = overLimit ? ` · ${overLimit} converted JPEG${overLimit === 1 ? '' : 's'} over 700KB` : '';
    $('copy-message').textContent = copyMode === 'web'
      ? `Converted ${converted} JPEG${converted === 1 ? '' : 's'} · copied ${copiedUnchanged} other file${copiedUnchanged === 1 ? '' : 's'} unchanged · ${skipped} already present · ${failed} failed${sizeNotice}`
      : `Copied ${copied} file${copied === 1 ? '' : 's'} unchanged · ${skipped} already present · ${failed} failed`;
    if (copyMode === 'web') {
      $('copy-complete-converted').textContent = `Converted ${converted} JPEG${converted === 1 ? '' : 's'}`;
      $('copy-complete-converted').hidden = false;
      completionSummary = `copied ${copiedUnchanged} other file${copiedUnchanged === 1 ? '' : 's'} · ${skipped} already present · ${failed} failed`;
    } else {
      $('copy-complete-converted').hidden = true;
      completionSummary = $('copy-message').textContent;
    }
    if (!failed && results.length > 0) {
      $('copy-button-label').textContent = 'COPY COMPLETED';
      $('copy-selected').classList.add('copy-complete');
      $('copy-selected').setAttribute('aria-label', 'Copy completed');
    }
  } catch (error) {
    $('copy-message').textContent = error.message || 'Copy failed. Check the destination folder.';
  } finally {
    state.copying = false;
    gallery.setAttribute('aria-busy', 'false');
    $('selection-hint').textContent = state.images.length ? 'Drag photos to the destination or select them full size. Browse other source folders to add more; your destination list stays.' : 'Choose a source folder to see your images.';
    render();
    if (completionSummary) {
      $('copy-complete-summary').textContent = completionSummary;
      $('copy-complete-dialog').showModal();
    }
  }
}

render();
