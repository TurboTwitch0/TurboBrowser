import { cleanDestination, parseAddressInput, normalizeUrl, normalizeArticle, normalizeShortcuts } from './browser-core.mjs';
import { catalog } from './catalog.mjs';
import { rankCatalog } from './catalog-search.mjs';
import { relatedSites } from './related-sites.mjs';
import { createCatalogView } from './catalog-view.mjs';
import { createReaderLibrary } from './reader-library.mjs';
import { registerOffline } from './offline.mjs';
import { createDailyMediaPreference } from './daily-media.mjs';
import { MAX_COLLECTION_BACKUP_BYTES, serializeCollectionBackup, parseCollectionBackup, mergeShortcuts, mergeSavedArticles, normalizeSiteBookmarks, mergeSiteBookmarks } from './collection-backup.mjs';
import { createShowcase } from './showcase.mjs';
import { createCollectionStore } from './collection-store.mjs';

const $ = (selector) => document.querySelector(selector);
const form = $('#search-form');
const input = $('#search-input');
const clearButton = $('#clear-button');
const cards = $('#daily-cards');
const shortcutList = $('#shortcuts');
const dialog = $('#shortcut-dialog');
const storageKeys = { shortcuts: 'turbobrowser-shortcuts', saved: 'turbobrowser-saved', sites: 'turbobrowser-site-bookmarks' };
const visitOnlyMessage = 'Browser storage is unavailable. Changes last for this visit.';
let toastTimer;

function notify(message, undo, focusTarget) {
  const status = $('#status-message');
  clearTimeout(toastTimer);
  status.textContent = message;
  if (undo) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'toast-undo';
    button.textContent = 'Undo';
    button.addEventListener('click', () => { status.hidden = true; undo(); if (focusTarget) $(focusTarget)?.focus(); });
    status.append(' ', button);
    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.className = 'toast-dismiss';
    dismiss.setAttribute('aria-label', 'Dismiss message');
    dismiss.textContent = '×';
    dismiss.addEventListener('click', () => { status.hidden = true; if (focusTarget) $(focusTarget)?.focus(); });
    status.append(dismiss);
  }
  status.hidden = false;
  revealCollectionFocus();
  if (!undo) toastTimer = setTimeout(() => { status.hidden = true; }, 6000);
}

function normalizedSaved(value) {
  return Array.isArray(value) ? [...new Map(value.map(normalizeArticle).filter(Boolean).map((item) => [item.url, item])).values()].slice(0, 100) : [];
}

const shortcutsStore = createCollectionStore({ key: storageKeys.shortcuts, normalize: normalizeShortcuts });
const savedStore = createCollectionStore({ key: storageKeys.saved, normalize: normalizedSaved });
const siteStore = createCollectionStore({ key: storageKeys.sites, normalize: normalizeSiteBookmarks });
let shortcuts = shortcutsStore.read();
let saved = savedStore.read();
let savedCatalog = siteStore.read();
const pendingCatalogSaves = new Set();
function storageIssueMessage(issue) {
  if (issue === 'unreadable') return 'The saved copy couldn’t be read. TurboBrowser kept it in place. Changes last for this visit.';
  return issue === 'unavailable' ? visitOnlyMessage : '';
}

function showStorageNotice(selector, message) {
  const notice = $(selector);
  if (notice.textContent !== message) notice.textContent = message;
  notice.hidden = !message;
}

function updateCollectionNotices() {
  const shortcutIssue = shortcutsStore.getStorageIssue();
  const siteIssue = siteStore.getStorageIssue();
  const readingIssue = savedStore.getStorageIssue();
  $('#shortcut-local-note').hidden = Boolean(shortcutIssue);
  showStorageNotice('#shortcut-storage-status', storageIssueMessage(shortcutIssue));
  showStorageNotice('#catalog-storage-status', storageIssueMessage(siteIssue));
  let backupNotice = '';
  if ([shortcutIssue, siteIssue, readingIssue].includes('unreadable')) {
    backupNotice = 'Some saved links couldn’t be read. A backup includes only shortcuts and saves currently available in this tab.';
  } else if (shortcutIssue || siteIssue || readingIssue) {
    backupNotice = 'Some changes only last for this visit. Export a backup to keep them.';
  }
  showStorageNotice('#backup-storage-status', backupNotice);
}

let editingShortcuts = false;
const pendingShortcutRemovals = new Set();
let editingShortcut = null;
let shortcutOpener = null;
let shortcutDialogSession = 0;
let shortcutSubmitting = false;
let dailyItems = [];
let feedState = 'loading';
let showSaved = false;
let refreshing = false;
let feedMessage = '';
let dailyDescription = 'Featured and popular articles from Wikipedia.';
const showcaseRoot = $('#reading-showcase');
const media = createDailyMediaPreference();
const showcase = createShowcase({ root: showcaseRoot, onToggleSave: (item, button) => toggleSaved(item, button), isSaved, imagesEnabled: media.getEnabled });
const reader = createReaderLibrary({ root: $('#reader'), dialog: $('#reader-dialog') });
reader.render();
$('#catalog-size').textContent = catalog.length;
const addressDialog = $('#address-dialog');
const addressPreview = $('#address-preview');
const addressDescription = $('#address-description');
const addressBack = $('#address-back');
const relatedPanel = $('#related-sites');
const relatedList = $('#related-sites-list');
const searchStatus = $('#search-status');
let activeAddress;
let addressOpener;
const addressHistory = [];
let passingToShortcut = false;
const localCatalog = createCatalogView({
  root: $('#catalog'),
  openSite: openCatalogAddress,
  openReader: (id, opener) => reader.open(id, opener),
  addShortcut: (site, opener) => suggestShortcut({ name: site.name, url: cleanDestination(site.url).url }, opener),
  hasShortcut: url => shortcuts.some(item => item.url === cleanDestination(url)?.url),
  savedSites: () => savedCatalog,
  toggleSaved: toggleCatalogSave,
});

async function toggleCatalogSave(id) {
  if (pendingCatalogSaves.has(id)) return;
  const shouldSave = !savedCatalog.includes(id);
  pendingCatalogSaves.add(id);
  try {
    const result = await siteStore.update(latest => ({
      items: shouldSave ? [id, ...latest] : latest.filter(savedId => savedId !== id),
    }));
    savedCatalog = siteStore.read();
    localCatalog.syncSaved();
    updateCollectionNotices();
    const message = shouldSave ? 'Site saved.' : 'Site removed from saved sites.';
    notify(result.stored ? message : `${message} ${visitOnlyMessage}`);
  } catch {
    notify('Couldn’t update your saved sites. Try again.');
  } finally {
    pendingCatalogSaves.delete(id);
  }
}

function openCatalogAddress(site, opener) {
  openAddress(cleanDestination(site.url), { site, opener });
}

function renderRelatedSites(site) {
  const suggestions = site ? relatedSites(site, catalog) : [];
  relatedPanel.hidden = suggestions.length === 0;
  relatedList.replaceChildren(...suggestions.map(suggestion => {
    const button = document.createElement('button');
    button.type = 'button';
    button.append(makeSpan('related-site-name', suggestion.name), makeSpan('related-site-domain', suggestion.domain));
    button.addEventListener('click', () => {
      addressHistory.push(site);
      openCatalogAddress(suggestion);
    });
    return button;
  }));
}

function openAddress(destination, { site, opener } = {}) {
  if (!destination) return;
  if (!addressDialog.open) {
    addressOpener = opener || document.activeElement;
    addressHistory.length = 0;
    passingToShortcut = false;
  }
  activeAddress = { name: site?.name || new URL(destination.url).hostname, url: destination.url };
  $('#address-title').textContent = site?.name || 'Open website';
  addressBack.hidden = addressHistory.length === 0;
  addressDescription.textContent = site?.description || '';
  addressDescription.hidden = !site?.description;
  addressPreview.value = destination.url;
  $('#visit-address').href = destination.url;
  $('#address-cleaned').hidden = !destination.removed;
  $('#address-status').textContent = '';
  renderRelatedSites(site);
  if (!addressDialog.open) addressDialog.showModal();
  addressDialog.scrollTop = 0;
  $('#address-title').focus({ preventScroll: true });
}

addressBack.addEventListener('click', () => {
  const site = addressHistory.pop();
  if (site) openCatalogAddress(site);
});

function suggestShortcut(site, opener) {
  if (shortcuts.some(item => item.url === site.url)) {
    notify('That website is already in your shortcuts.');
    return;
  }
  openShortcutDialog(null, { suggested: site, opener });
}

$('#close-address').addEventListener('click', () => addressDialog.close());
addressDialog.addEventListener('close', () => {
  if (!addressDialog.open && !passingToShortcut && addressOpener?.isConnected) addressOpener.focus({ preventScroll: true });
});
$('#save-address').addEventListener('click', () => {
  if (shortcuts.some(item => item.url === activeAddress.url)) {
    $('#address-status').textContent = 'This website is already in your shortcuts.';
    return;
  }
  passingToShortcut = true;
  addressDialog.close();
  suggestShortcut(activeAddress, addressOpener);
});
$('#copy-address').addEventListener('click', async () => {
  const address = addressPreview.value;
  try {
    await navigator.clipboard.writeText(address);
    if (addressDialog.open && addressPreview.value === address) $('#address-status').textContent = 'Link copied.';
  } catch {
    if (!addressDialog.open || addressPreview.value !== address) return;
    addressPreview.focus();
    addressPreview.select();
    $('#address-status').textContent = 'Copy the selected address.';
  }
});

function clearSearchStatus() {
  searchStatus.hidden = true;
  searchStatus.textContent = '';
  input.removeAttribute('aria-invalid');
}
function clearSearch() {
  input.value = '';
  clearButton.hidden = true;
  clearSearchStatus();
}
form.addEventListener('submit', event => {
  event.preventDefault();
  if (event.isComposing) return;
  clearSearchStatus();
  const text = input.value.trim();
  if (!text) { input.focus(); return; }
  const destination = parseAddressInput(text);
  if (destination.kind === 'address') openAddress(destination, { opener: input });
  else if (destination.kind === 'invalid') {
    searchStatus.textContent = 'Enter a valid web address, such as example.com.';
    searchStatus.hidden = false;
    input.setAttribute('aria-invalid', 'true');
    input.focus();
  } else localCatalog.search(text);
});
input.addEventListener('input', () => {
  clearButton.hidden = !input.value;
  clearSearchStatus();
});
clearButton.addEventListener('click', () => {
  clearSearch();
  localCatalog.search('', { reveal: false });
  input.focus();
});
$('#catalog').addEventListener('catalog-reset', clearSearch);
$('#lucky-button').addEventListener('click', event => localCatalog.surprise(event.currentTarget));
const commandDialog = $('#command-menu');
const commandTrigger = $('#command-menu-trigger');
let commandMenu;
let openingCommandMenu = false;

function focusHeading(selector) {
  const heading = $(selector);
  heading.tabIndex = -1;
  heading.focus();
}

function getCommands(value) {
  const query = value.trim().slice(0, 200);
  const actions = [
    { id: 'search', label: 'Search the catalog', detail: 'Focus the address bar', run: () => input.focus() },
    { id: 'sites', label: 'Browse sites', detail: 'Open the directory', run: () => focusHeading('#catalog-title') },
    { id: 'saved', label: 'Saved sites', detail: 'Find your bookmarks', run: () => localCatalog.showSavedSites() },
    { id: 'reader', label: 'Open Reader', detail: 'Find a read or import an article', run: () => focusHeading('#reader-library-title') },
    { id: 'reading-list', label: 'Reading list', detail: 'Open saved daily picks', run: () => { setFeedFilter(true); focusHeading('#daily-title'); } },
  ];
  const searchTerms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (...fields) => searchTerms.every(term => fields.some(field => field.toLowerCase().includes(term)));
  const actionCommands = actions.filter(action => matches(action.label, action.detail)).map(action => ({ ...action, group: 'Actions' }));
  const shortcutCommands = shortcuts.filter(shortcut => matches(shortcut.name, shortcut.url)).slice(0, 4).map(shortcut => ({
    id: `shortcut:${shortcut.url}`, group: 'Shortcuts', label: shortcut.name, detail: new URL(shortcut.url).hostname,
    run: opener => openAddress(cleanDestination(shortcut.url), { opener }),
  }));
  const siteCommands = rankCatalog(catalog, query).slice(0, query ? 6 : 3).map(site => ({
    id: `site:${site.id}`, group: 'Sites', label: site.name, detail: site.domain,
    run: opener => openCatalogAddress(site, opener),
  }));
  const destination = parseAddressInput(query);
  if (destination.kind === 'address' && !siteCommands.length && !shortcutCommands.length) {
    return [{ id: 'address', group: 'Address', label: 'Open website address', detail: new URL(destination.url).hostname,
      run: opener => openAddress(destination, { opener }) }];
  }
  // Typed queries favor destinations. The empty menu provides a map of the app.
  return query ? [...shortcutCommands, ...siteCommands, ...actionCommands] : [...actionCommands, ...shortcutCommands, ...siteCommands];
}

async function toggleCommandMenu(opener) {
  if (commandMenu?.isOpen()) {
    commandMenu.close();
    return;
  }
  if (openingCommandMenu || document.querySelector('dialog[open]')) return;
  openingCommandMenu = true;
  try {
    if (!commandMenu) {
      const { createCommandMenu } = await import('./vendor/command-menu.mjs');
      commandMenu = createCommandMenu({ dialog: commandDialog, getCommands });
    }
    if (!document.querySelector('dialog[open]')) commandMenu.open(opener);
  } catch {
    input.focus();
    notify('Quick launch couldn’t open. You can still search here.');
  } finally {
    openingCommandMenu = false;
  }
}

commandTrigger.addEventListener('click', () => toggleCommandMenu(commandTrigger));
document.addEventListener('keydown', event => {
  if (event.isComposing) return;
  const openDialog = document.querySelector('dialog[open]');
  const launchShortcut = event.key.toLowerCase() === 'k' && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
  if (launchShortcut && (!openDialog || openDialog === commandDialog)) {
    event.preventDefault();
    if (!event.repeat) void toggleCommandMenu(document.activeElement);
    return;
  }
  const typing = event.target.closest('input, textarea, select, [contenteditable]');
  if (!openDialog && event.key === '/' && !typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
    event.preventDefault();
    input.focus();
    input.select();
  }
});

function makeLink(url, className) {
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.referrerPolicy = 'no-referrer';
  link.className = className;
  return link;
}
function makeSpan(className, text) {
  const span = document.createElement('span');
  span.className = className;
  span.textContent = text;
  return span;
}
function makeArrow() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'external-icon');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M7 17 17 7M7 7h10v10');
  svg.append(path);
  return svg;
}

function renderShortcuts() {
  updateCollectionNotices();
  const active = document.activeElement;
  const focusedShortcut = active?.closest('.shortcut-wrap');
  const focusedIndex = focusedShortcut ? [...shortcutList.children].indexOf(focusedShortcut) : -1;
  const focusedAddress = focusedShortcut?.querySelector('.shortcut').href;
  const focusedControl = active?.matches('.remove-shortcut') ? '.remove-shortcut' : active?.matches('.edit-shortcut') ? '.edit-shortcut' : '.shortcut';
  shortcutList.replaceChildren(...shortcuts.map((item) => {
    const wrap = document.createElement('div');
    wrap.className = 'shortcut-wrap';
    const link = makeLink(item.url, 'shortcut');
    const icon = makeSpan('shortcut-icon', Array.from(item.name)[0].toUpperCase());
    icon.setAttribute('aria-hidden', 'true');
    const arrow = makeSpan('shortcut-arrow', '');
    arrow.append(makeArrow());
    arrow.setAttribute('aria-hidden', 'true');
    link.append(icon, makeSpan('', item.name), arrow);
    link.title = `${item.name} — ${new URL(item.url).hostname} (opens in a new tab)`;
    wrap.append(link);
    if (editingShortcuts) {
      wrap.classList.add('is-editing');
      const tools = document.createElement('div');
      tools.className = 'shortcut-tools';
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'edit-shortcut';
      edit.textContent = 'Edit';
      edit.setAttribute('aria-label', `Edit ${item.name} shortcut`);
      edit.addEventListener('click', () => openShortcutDialog(item));
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'remove-shortcut';
      remove.setAttribute('aria-label', `Remove ${item.name} shortcut`);
      remove.textContent = '×';
      if (pendingShortcutRemovals.has(item.url)) remove.setAttribute('aria-disabled', 'true');
      remove.addEventListener('click', async () => {
        if (pendingShortcutRemovals.has(item.url)) return;
        pendingShortcutRemovals.add(item.url);
        remove.setAttribute('aria-disabled', 'true');
        const result = await shortcutsStore.update((latest) => {
          const position = latest.findIndex((shortcut) => shortcut.url === item.url);
          if (position === -1 || latest[position].name !== item.name) return { items: latest, removed: null };
          return { items: latest.filter((shortcut) => shortcut.url !== item.url), removed: latest[position], position };
        }).catch(() => null);
        pendingShortcutRemovals.delete(item.url);
        shortcuts = shortcutsStore.read();
        renderShortcuts();
        if (!result) { notify('Couldn’t remove this shortcut. Try again.'); return; }
        if (!result.removed) { notify('This shortcut changed in another tab. Your current shortcuts are still here.'); return; }
        notify(`${result.removed.name} removed.${result.stored ? '' : ` ${visitOnlyMessage}`}`, async () => {
          const restored = await shortcutsStore.update((latest) => {
            if (latest.some((shortcut) => shortcut.url === result.removed.url)) return { items: latest };
            if (latest.length >= 8) return { items: latest, error: 'All eight shortcut spaces are in use. Remove one before restoring this shortcut.' };
            const next = [...latest];
            next.splice(Math.min(result.position, next.length), 0, result.removed);
            return { items: next };
          });
          shortcuts = shortcutsStore.read();
          renderShortcuts();
          if (restored.error) notify(restored.error);
          else if (!restored.stored) notify(visitOnlyMessage);
        }, '#edit-shortcuts');
      });
      tools.append(edit, remove);
      wrap.append(tools);
    }
    return wrap;
  }));
  if (!shortcuts.length) {
    const empty = document.createElement('div');
    empty.className = 'shortcuts-empty';
    const symbol = makeSpan('', '');
    symbol.append(makeArrow());
    symbol.setAttribute('aria-hidden', 'true');
    empty.append(symbol, 'A little space for your favorite places. Add your first shortcut below.');
    shortcutList.append(empty);
  }
  $('#edit-shortcuts').textContent = editingShortcuts ? 'Done' : 'Edit';
  $('#edit-shortcuts').setAttribute('aria-pressed', String(editingShortcuts));
  $('#edit-shortcuts').hidden = false;
  localCatalog.syncShortcuts();
  const add = $('#add-shortcut');
  add.hidden = shortcuts.length >= 8;
  if (focusedIndex >= 0) {
    const entries = [...shortcutList.querySelectorAll('.shortcut-wrap')];
    const next = entries.find(entry => entry.querySelector('.shortcut').href === focusedAddress)
      || entries[Math.min(focusedIndex, entries.length - 1)];
    (next?.querySelector(focusedControl) || next?.querySelector('.shortcut') || add).focus();
  } else if (active === add && add.hidden) {
    $('#edit-shortcuts').focus();
  }
}
$('#edit-shortcuts').addEventListener('click', () => { editingShortcuts = !editingShortcuts; renderShortcuts(); });
function openShortcutDialog(item = null, { suggested, opener } = {}) {
  shortcutOpener = opener || null;
  shortcutDialogSession++;
  shortcutSubmitting = false;
  $('#shortcut-form button[type="submit"]').disabled = false;
  editingShortcut = item ? { ...item } : null;
  $('#shortcut-form').reset();
  $('#shortcut-dialog-title').textContent = item ? 'Make it yours.' : 'One less click.';
  $('#shortcut-dialog-description').textContent = item ? 'Update this shortcut without moving it from your launchpad.' : 'Add a favorite place to your everyday launchpad.';
  $('#shortcut-submit-label').textContent = item ? 'Save changes' : 'Add shortcut';
  $('#shortcut-name').value = (item?.name || suggested?.name || '').slice(0, 32);
  $('#shortcut-url').value = item?.url || suggested?.url || '';
  $('#shortcut-error').textContent = '';
  $('#shortcut-url').removeAttribute('aria-invalid');
  dialog.showModal();
  $('#shortcut-name').select();
}
$('#add-shortcut').addEventListener('click', () => openShortcutDialog());
dialog.addEventListener('close', () => {
  if (dialog.open) return;
  shortcutDialogSession++;
  const target = editingShortcut || $('#add-shortcut').hidden ? '#edit-shortcuts' : '#add-shortcut';
  if (shortcutOpener?.isConnected) shortcutOpener.focus();
  else $(target).focus();
  shortcutOpener = null;
});
$('#close-dialog').addEventListener('click', () => dialog.close());
$('#cancel-shortcut').addEventListener('click', () => dialog.close());
$('#shortcut-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (shortcutSubmitting) return;
  const name = $('#shortcut-name').value.trim();
  const url = cleanDestination(normalizeUrl($('#shortcut-url').value, true))?.url;
  if (!name || !url) {
    $('#shortcut-error').textContent = !name ? 'Give your shortcut a name.' : 'Enter a valid website address, such as https://example.com.';
    $('#shortcut-url').setAttribute('aria-invalid', String(!url));
    (!name ? $('#shortcut-name') : $('#shortcut-url')).focus();
    return;
  }
  const session = shortcutDialogSession;
  const original = editingShortcut;
  shortcutSubmitting = true;
  $('#shortcut-form button[type="submit"]').disabled = true;
  const result = await shortcutsStore.update((latest) => {
    if (!dialog.open || session !== shortcutDialogSession) return { items: latest, cancelled: true };
    if ($('#shortcut-name').value.trim() !== name || cleanDestination(normalizeUrl($('#shortcut-url').value, true))?.url !== url) {
      return { items: latest, error: 'Your draft changed while waiting. Review it and save again.' };
    }
    const editingIndex = original ? latest.findIndex((item) => item.url === original.url) : -1;
    if (original && (editingIndex === -1 || latest[editingIndex].name !== original.name)) {
      return { items: latest, error: 'This shortcut changed in another tab. Your draft is still here. Close and reopen the shortcut to review the latest version.' };
    }
    if (latest.some((item, index) => item.url === url && index !== editingIndex)) return { items: latest, error: 'That website is already in your shortcuts.' };
    if (!original && latest.length >= 8) return { items: latest, error: 'You can keep up to eight shortcuts. Remove one to make room.' };
    const updated = { name: name.slice(0, 32), url };
    return { items: original ? latest.map((item, index) => index === editingIndex ? updated : item) : [...latest, updated] };
  });
  shortcuts = shortcutsStore.read();
  renderShortcuts();
  if (!dialog.open || session !== shortcutDialogSession) return;
  shortcutSubmitting = false;
  $('#shortcut-form button[type="submit"]').disabled = false;
  if (result.cancelled) return;
  if (result.error) { $('#shortcut-error').textContent = result.error; $('#shortcut-url').focus(); return; }
  dialog.close();
  if (!shortcutOpener && $('#add-shortcut').hidden) $('#edit-shortcuts').focus();
  const message = original ? `${name} shortcut updated.` : `${name} added to your shortcuts.`;
  notify(result.stored ? message : visitOnlyMessage);
});

function updateSavedCounts() {
  $('#saved-count').textContent = saved.length;
  $('#filter-count').textContent = saved.length;
}
function isSaved(item) { return saved.some((article) => article.url === item.url); }
function updateSaveButton(button, item) {
  button.setAttribute('aria-pressed', String(isSaved(item)));
  button.setAttribute('aria-label', `${isSaved(item) ? 'Remove from' : 'Save to'} reading list: ${item.title}`);
  button.title = isSaved(item) ? 'Remove from reading list' : 'Save for later';
}
async function toggleSaved(item, button) {
  const returnFocus = readingFocus();
  const shouldSave = button.getAttribute('aria-pressed') !== 'true';
  button.disabled = true;
  const result = await savedStore.update((latest) => {
    const existing = latest.find((article) => article.url === item.url);
    if (shouldSave) {
      if (existing) return { items: latest, action: 'saved' };
      if (latest.length >= 100) return { items: latest, error: 'Your reading list has 100 articles. Remove one to save another.' };
      return { items: [item, ...latest], action: 'saved' };
    }
    return { items: latest.filter((article) => article.url !== item.url), action: 'removed', removed: existing };
  });
  saved = savedStore.read();
  updateSavedCounts();
  if (showSaved) {
    const focus = document.activeElement === document.body || document.activeElement === button ? returnFocus : readingFocus();
    renderPicks({ focus });
  }
  else {
    updateSaveButton(button, item);
    cards.querySelectorAll('.save-article').forEach((otherButton) => {
      if (otherButton.dataset.articleUrl === item.url) updateSaveButton(otherButton, item);
    });
  }
  showcase.syncSaved();
  button.disabled = false;
  if (result.error) { notify(result.error); return; }
  const message = result.action === 'removed' ? 'Removed from your reading list.' : 'Saved to your reading list in this browser.';
  notify(`${message}${result.stored ? '' : ` ${visitOnlyMessage}`}`, result.removed ? async () => {
    const restored = await savedStore.update((latest) => {
      if (latest.some((article) => article.url === result.removed.url)) return { items: latest };
      if (latest.length >= 100) return { items: latest, error: 'Your reading list is full. Remove one article before restoring this one.' };
      return { items: [result.removed, ...latest] };
    });
    saved = savedStore.read();
    updateSavedCounts();
    renderPicks();
    if (restored.error) notify(restored.error);
    else if (!restored.stored) notify(visitOnlyMessage);
  } : undefined, '#saved-filter');
}
function makeArticle(item, index) {
  const card = document.createElement('article');
  card.className = `daily-card${index === 0 && !showSaved ? ' featured' : ''}`;
  const link = makeLink(item.url, 'article-link');
  link.title = `${item.title} (opens in a new tab)`;
  const heading = document.createElement('h3');
  heading.className = 'daily-card-title';
  heading.textContent = item.title;
  link.append(makeSpan('daily-card-kind', item.kind), heading);
  if (item.description) {
    const description = document.createElement('p');
    description.className = 'daily-card-description';
    description.textContent = item.description;
    link.append(description);
  }
  const bottom = document.createElement('div');
  bottom.className = 'card-bottom';
  const host = new URL(item.url).hostname;
  const source = makeSpan('article-source', host.endsWith('.wikipedia.org') ? 'Wikipedia' : host);
  source.append(makeArrow());
  bottom.append(source);
  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'save-article';
  save.dataset.articleUrl = item.url;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M6 4h12v17l-6-4-6 4V4Z');
  svg.append(path);
  save.append(svg);
  updateSaveButton(save, item);
  save.addEventListener('click', () => toggleSaved(item, save));
  bottom.append(save);
  card.append(link, bottom);
  return card;
}
function renderState(title, text, kind) {
  const state = document.createElement('div');
  state.className = 'daily-state';
  const symbol = makeSpan('state-icon', kind === 'error' ? '↻' : '↗');
  symbol.setAttribute('aria-hidden', 'true');
  const heading = document.createElement('strong');
  heading.textContent = title;
  const copy = makeSpan('state-copy', text);
  state.append(symbol, heading, copy);
  const actions = document.createElement('div');
  actions.className = 'state-actions';
  if (kind === 'saved') {
    const explore = document.createElement('button');
    explore.type = 'button';
    explore.className = 'action-button primary';
    explore.textContent = 'Explore fresh picks ↗';
    explore.addEventListener('click', () => { setFeedFilter(false); $('#all-filter').focus(); });
    actions.append(explore);
  }
  if (kind === 'filtered') {
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'action-button primary';
    clear.textContent = 'Clear search';
    clear.addEventListener('click', () => { $('#saved-search').value = ''; renderPicks(); $('#saved-search').focus(); });
    actions.append(clear);
  }
  if (kind === 'error') {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'action-button primary';
    button.textContent = 'Try again';
    button.addEventListener('click', () => {
      $('#daily-title').focus({ preventScroll: true });
      loadDailyPicks({ explicitRefresh: true });
    });
    actions.append(button);
    const fallback = makeLink('https://en.wikipedia.org/wiki/Main_Page', 'action-button');
    fallback.textContent = 'Explore Wikipedia ↗';
    actions.append(fallback);
  }
  state.append(actions);
  cards.replaceChildren(state);
}
function renderLoading() {
  const message = document.createElement('p');
  message.className = 'loading-message';
  message.textContent = 'Finding your next good read…';
  const grid = document.createElement('div');
  grid.className = 'loading-grid';
  grid.setAttribute('aria-hidden', 'true');
  for (let index = 0; index < 3; index++) {
    const card = document.createElement('div');
    card.className = 'loading-card';
    for (let line = 0; line < 4; line++) card.append(makeSpan('skeleton-line', ''));
    grid.append(card);
  }
  cards.replaceChildren(message, grid);
}
function revealCollectionFocus(target = document.activeElement) {
  if (!target || (!cards.contains(target) && !target.closest('.launchpad, .catalog-section'))) return;
  target.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  const message = $('#status-message');
  if (message.hidden) return;
  const read = target.getBoundingClientRect();
  const notice = message.getBoundingClientRect();
  if (read.top < notice.bottom && read.bottom > notice.top && read.left < notice.right && read.right > notice.left) {
    target.scrollIntoView({ block: 'center', behavior: 'instant' });
  }
}
function readingFocus() {
  const active = document.activeElement;
  if (active === $('#saved-search')) return { search: true };
  const card = active?.closest('.daily-card');
  if (!card || !cards.contains(card)) return null;
  return {
    url: card.querySelector('.article-link').href,
    index: [...cards.children].indexOf(card),
    control: active.classList.contains('save-article') ? '.save-article' : '.article-link',
  };
}
function renderPicks({ focus = readingFocus() } = {}) {
  updateCollectionNotices();
  $('#daily-eyebrow').textContent = showSaved ? 'YOUR PERSONAL SHELF' : 'A FRESH PERSPECTIVE';
  $('#daily-title').textContent = showSaved ? 'Good reads. Kept close.' : 'A little discovery. Every day.';
  $('#daily-description').textContent = showSaved ? 'Find and revisit the articles you’ve saved.' : dailyDescription;
  $('#daily-date').hidden = showSaved || !dailyItems.length;
  $('#refresh-feed').hidden = showSaved;
  const readingNotice = showSaved ? storageIssueMessage(savedStore.getStorageIssue()) : feedMessage;
  showStorageNotice('#feed-notice', readingNotice);
  $('#reading-tools').hidden = !showSaved || !saved.length;
  cards.dataset.view = showSaved ? 'saved' : feedState;
  showcaseRoot.hidden = showSaved || feedState !== 'ready' || dailyItems.length === 0;
  $('#more-picks-label').hidden = showSaved || feedState !== 'ready' || dailyItems.length < 2;
  showcase.syncSaved();
  const fold = (value) => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  const query = fold($('#saved-search').value.trim());
  const items = showSaved ? saved.filter((item) => fold(`${item.title} ${item.description} ${item.kind}`).includes(query)) : dailyItems;
  $('#reading-results').textContent = query ? `${items.length} of ${saved.length} saved reads` : `${saved.length} saved ${saved.length === 1 ? 'read' : 'reads'}`;
  if (items.length) {
    const gridItems = showSaved ? items : items.slice(1);
    cards.replaceChildren(...gridItems.map((item, index) => makeArticle(item, index + 1)));
  }
  else if (showSaved && saved.length && query) renderState('No reads found.', 'Try a different title, topic, or article type. Your saved articles are still here.', 'filtered');
  else if (showSaved) renderState('Your next good read starts here.', 'Bookmark a fresh pick and it will be waiting here. No account needed. Just this browser.', 'saved');
  else if (feedState === 'loading') renderLoading();
  else renderState('A small pause in discovery.', 'Fresh picks couldn’t load. Try again, visit Wikipedia, or open your saved reads. Search still works.', 'error');
  cards.setAttribute('aria-busy', String(!showSaved && feedState === 'loading'));
  if (focus) {
    const rendered = [...cards.querySelectorAll('.daily-card')];
    const next = rendered.find((card) => card.querySelector('.article-link').href === focus.url) || rendered[Math.min(focus.index, rendered.length - 1)];
    const target = (focus.search && !$('#reading-tools').hidden ? $('#saved-search') : next?.querySelector(focus.control)) || cards.querySelector('.state-actions button') || $('#saved-filter');
    target.focus({ preventScroll: true });
    revealCollectionFocus(target);
  }
}
function setFeedFilter(value, updateLocation = true) {
  showSaved = value;
  [$('#all-filter'), $('#saved-filter')].forEach((button, index) => {
    const active = index === Number(value);
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  $('#saved-nav').setAttribute('aria-current', value ? 'location' : 'false');
  $('#discover-nav').setAttribute('aria-current', value ? 'false' : 'location');
  renderPicks();
  const destination = value ? '#reading-list' : '#discover';
  if (updateLocation && window.location.hash !== destination) {
    const url = new URL(window.location.href);
    url.hash = destination;
    try { window.history.pushState(window.history.state, '', url); }
    catch { /* Reading controls still work if this browser restricts history. */ }
  }
}
$('#all-filter').addEventListener('click', () => setFeedFilter(false));
$('#saved-filter').addEventListener('click', () => setFeedFilter(true));
[$('#discover-nav'), $('#saved-nav')].forEach((link) => link.addEventListener('click', (event) => {
  if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  setFeedFilter(link.id === 'saved-nav');
  $('#discover').scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  $('#daily-title').focus({ preventScroll: true });
}));
window.addEventListener('hashchange', () => {
  setFeedFilter(window.location.hash === '#reading-list', false);
});
$('#saved-search').addEventListener('input', renderPicks);
$('#refresh-feed').addEventListener('click', () => loadDailyPicks({ explicitRefresh: true }));

async function loadDailyPicks({ explicitRefresh = false } = {}) {
  if (refreshing) return;
  refreshing = true;
  const refreshButton = $('#refresh-feed');
  refreshButton.disabled = true;
  refreshButton.setAttribute('aria-label', 'Refreshing published picks');
  $('#refresh-label').textContent = 'Refreshing…';
  feedState = dailyItems.length ? 'ready' : 'loading';
  feedMessage = '';
  renderPicks();
  try {
    const response = await fetch('./daily-content.json', { cache: 'no-store', signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error(`Daily content request failed: ${response.status}`);
    const data = await response.json();
    if (!Array.isArray(data.items)) throw new Error('No daily articles received');
    const nextItems = [...new Map(data.items.map(normalizeArticle).filter(Boolean).map((item) => [item.url, item])).values()].slice(0, 12);
    if (!nextItems.length) throw new Error('No valid daily articles received');
    dailyItems = nextItems;
    showcase.setItems(dailyItems);
    dailyDescription = typeof data.description === 'string' ? data.description : 'Featured and popular articles from Wikipedia.';
    const updated = typeof data.updatedAt === 'string' ? new Date(data.updatedAt) : new Date(NaN);
    const label = $('#daily-date');
    if (!Number.isNaN(updated.valueOf())) {
      label.textContent = `Updated ${new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(updated)}`;
      label.title = `Last refreshed ${updated.toLocaleString()}`;
    } else {
      label.textContent = 'Update time unavailable';
      label.removeAttribute('title');
    }
    if (explicitRefresh && response.headers.get('X-TurboBrowser-Feed-Source') === 'cache') {
      feedMessage = 'Couldn’t refresh. Showing saved picks.';
    }
    if (Date.now() - updated.valueOf() > 48 * 60 * 60 * 1000) {
      feedMessage = `${feedMessage || 'Showing the last available picks.'} The next daily update may be delayed.`;
    }
    feedState = 'ready';
  } catch {
    feedState = dailyItems.length ? 'ready' : 'error';
    feedMessage = dailyItems.length ? 'Couldn’t refresh right now. Your loaded picks are still available; try Refresh again in a moment.' : '';
  }
  refreshing = false;
  refreshButton.disabled = false;
  refreshButton.setAttribute('aria-label', 'Refresh the latest published Wikipedia picks');
  $('#refresh-label').textContent = 'Refresh';
  renderPicks();
}

const mediaToggle = $('#daily-media-enabled');
mediaToggle.checked = media.getEnabled();
mediaToggle.addEventListener('change', () => {
  if (!media.setEnabled(mediaToggle.checked)) notify(visitOnlyMessage);
  showcase.syncImage();
});

const backupStatus = $('#backup-status');
const backupFile = $('#collection-file');
const exportButton = $('#export-collections');
const importButton = $('#import-collections');
exportButton.addEventListener('click', () => {
  try {
    const shortcuts = shortcutsStore.read();
    const saved = savedStore.read();
    const sites = siteStore.read();
    updateCollectionNotices();
    const json = serializeCollectionBackup({ shortcuts, saved, sites });
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const download = document.createElement('a');
    download.href = url;
    download.download = 'turbobrowser-links.json';
    document.body.append(download);
    download.click();
    download.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    backupStatus.textContent = `Exported ${shortcuts.length} shortcuts, ${sites.length} sites, and ${saved.length} saved reads.`;
  } catch (error) {
    backupStatus.textContent = error.message || 'Couldn’t download this backup.';
  }
});
importButton.addEventListener('click', () => backupFile.click());
backupFile.addEventListener('change', async () => {
  const file = backupFile.files[0];
  if (!file) return;
  importButton.disabled = true;
  try {
    if (file.size > MAX_COLLECTION_BACKUP_BYTES) throw new Error('Choose a backup under 512 KB.');
    const backup = parseCollectionBackup(await file.text());
    const imports = await Promise.allSettled([
      shortcutsStore.update(latest => mergeShortcuts(latest, backup.shortcuts)),
      savedStore.update(latest => mergeSavedArticles(latest, backup.saved)),
      siteStore.update(latest => mergeSiteBookmarks(latest, backup.sites)),
    ]);
    shortcuts = shortcutsStore.read();
    saved = savedStore.read();
    savedCatalog = siteStore.read();
    renderShortcuts();
    updateSavedCounts();
    renderPicks();
    localCatalog.syncSaved();
    const results = imports.map(entry => entry.status === 'fulfilled' ? entry.value : null);
    const added = results.reduce((count, result) => count + (result?.added || 0), 0);
    const skipped = results.reduce((count, result) => count + (result?.duplicates || 0) + (result?.overflow || 0), backup.invalid);
    const details = [`Added ${added} ${added === 1 ? 'entry' : 'entries'}.`];
    if (skipped) details.push(`Skipped ${skipped} invalid, duplicate, or excess entries.`);
    if (results.includes(null)) details.push('Part of the backup could not be imported.');
    if (results.some(result => result && !result.stored)) details.push(visitOnlyMessage);
    backupStatus.textContent = details.join(' ');
  } catch (error) {
    backupStatus.textContent = error.message || 'Couldn’t import this backup.';
  } finally {
    backupFile.value = '';
    importButton.disabled = false;
  }
});

window.addEventListener('storage', (event) => {
  if (media.applyStorageEvent(event)) {
    mediaToggle.checked = media.getEnabled();
    showcase.syncImage();
  }
  if (event.key === storageKeys.saved || event.key === null) { saved = savedStore.read(); updateSavedCounts(); renderPicks(); }
  if (event.key === storageKeys.sites || event.key === null) {
    savedCatalog = siteStore.read();
    localCatalog.syncSaved();
    updateCollectionNotices();
  }
  if (event.key === storageKeys.shortcuts || event.key === null) { shortcuts = shortcutsStore.read(); renderShortcuts(); }
});
renderShortcuts();
updateSavedCounts();
setFeedFilter(window.location.hash === '#reading-list', false);
loadDailyPicks();
void registerOffline({ status: $('#offline-status') });
