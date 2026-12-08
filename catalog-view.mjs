import { catalog } from './catalog.mjs';
import { orderSavedSites } from './catalog-order.mjs';
import { catalogTopics, rankCatalog } from './catalog-search.mjs';
import { readerArticlesForSite } from './reader.mjs';

const pageSize = 9;
const savedSortKey = 'turbobrowser-saved-site-order';

/** Render the bundled catalog without sending searches or loading page previews. */
export function createCatalogView({ root, openSite, openReader, addShortcut, hasShortcut, savedSites, toggleSaved }) {
  const document = root.ownerDocument;
  const heading = root.querySelector('#catalog-title');
  const filters = root.querySelector('#catalog-topics');
  const summary = root.querySelector('#catalog-summary');
  const filterInput = root.querySelector('#catalog-filter');
  const clearFilter = root.querySelector('#clear-catalog-filter');
  const grid = root.querySelector('#catalog-grid');
  const empty = root.querySelector('#catalog-empty');
  const more = root.querySelector('#catalog-more');
  const mix = root.querySelector('#catalog-mix');
  const savedFilter = root.querySelector('#catalog-saved');
  const savedCount = root.querySelector('#catalog-saved-count');
  const savedTools = root.querySelector('#catalog-saved-tools');
  const sortSelect = root.querySelector('#saved-sort');
  try {
    const preferredOrder = document.defaultView.localStorage.getItem(savedSortKey);
    if ([...sortSelect.options].some(option => option.value === preferredOrder)) sortSelect.value = preferredOrder;
  } catch { /* Sorting still works for this visit. */ }
  let ordered = catalog;
  let topic = 'All';
  let savedOnly = false;
  let query = '';
  let matches = [];
  let visible = 0;
  let previousSurprise;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  const topicButtons = catalogTopics.map(name => {
    const button = element('button', 'catalog-topic', name === 'All' ? 'All sites' : name);
    button.type = 'button';
    button.addEventListener('click', () => {
      topic = name;
      render();
    });
    return button;
  });
  filters.replaceChildren(...topicButtons);

  function action(text, callback, { primary = false, title = '' } = {}) {
    const button = element('button', `action-button${primary ? ' primary' : ''}`, text);
    button.type = 'button';
    if (title) button.setAttribute('aria-label', title);
    button.addEventListener('click', () => callback(button));
    return button;
  }

  function makeCard(site) {
    const card = element('article', 'catalog-card');
    card.dataset.siteId = site.id;
    const header = element('div', 'catalog-card-head');
    const mark = element('span', 'catalog-mark', site.mark);
    mark.setAttribute('aria-hidden', 'true');
    const identity = element('div');
    identity.append(element('h3', '', site.name), element('span', 'catalog-domain', site.domain));
    header.append(mark, identity);
    const actions = element('div', 'catalog-card-actions');
    const visit = action('Open site', opener => openSite(site, opener), { primary: true, title: `Open site ${site.name}` });
    const shortcut = action('Add shortcut', opener => addShortcut(site, opener), { title: `Add shortcut for ${site.name}` });
    shortcut.dataset.shortcutUrl = site.url;
    shortcut.dataset.siteName = site.name;
    const save = action('Save site', () => toggleSaved(site.id), { title: `Save site ${site.name}` });
    save.dataset.saveSite = site.id;
    save.dataset.siteName = site.name;
    actions.append(visit, save, shortcut);
    const reading = readerArticlesForSite(site.id)[0];
    if (reading) actions.append(action('Read here', opener => openReader(reading.id, opener), { title: `Read here: ${reading.title}` }));
    card.append(header, element('p', 'catalog-description', site.description), actions);
    return card;
  }

  function syncShortcuts() {
    grid.querySelectorAll('[data-shortcut-url]').forEach(button => {
      const saved = hasShortcut(button.dataset.shortcutUrl);
      button.textContent = saved ? 'In shortcuts' : 'Add shortcut';
      button.setAttribute('aria-label', saved ? `In shortcuts: ${button.dataset.siteName}` : `Add shortcut for ${button.dataset.siteName}`);
      button.setAttribute('aria-disabled', String(saved));
    });
  }

  function syncSavedButtons() {
    const ids = new Set(savedSites());
    savedCount.textContent = ids.size;
    grid.querySelectorAll('[data-save-site]').forEach(button => {
      const saved = ids.has(button.dataset.saveSite);
      button.textContent = saved ? 'Saved' : 'Save site';
      button.setAttribute('aria-pressed', String(saved));
      button.setAttribute('aria-label', saved ? `Saved: ${button.dataset.siteName}, remove from saved sites` : `Save site ${button.dataset.siteName}`);
    });
  }

  function syncSaved() {
    if (!savedOnly) { syncSavedButtons(); return; }
    const active = document.activeElement;
    const focusedCard = grid.contains(active) ? active.closest('.catalog-card') : null;
    const focusIndex = focusedCard ? [...grid.children].indexOf(focusedCard) : -1;
    const limit = visible;
    render();
    while (visible < limit && visible < matches.length) showMore();
    if (focusedCard) {
      const cards = [...grid.children];
      const next = cards.find(card => card.dataset.siteId === focusedCard.dataset.siteId) || cards[Math.min(focusIndex, cards.length - 1)];
      (next?.querySelector(active.matches('[data-save-site]') ? '[data-save-site]' : 'button') || savedFilter).focus();
    }
  }

  function showMore({ focus = false } = {}) {
    const cards = matches.slice(visible, visible + pageSize).map(makeCard);
    grid.append(...cards);
    visible += cards.length;
    empty.hidden = matches.length > 0;
    more.hidden = visible >= matches.length;
    if (!more.hidden) more.textContent = `Show ${Math.min(pageSize, matches.length - visible)} more sites`;
    const scope = `${savedOnly ? 'saved ' : ''}${topic === 'All' ? '' : `${topic.toLowerCase()} `}sites`;
    summary.textContent = query
      ? `${matches.length} ${matches.length === 1 ? 'match' : 'matches'} for “${query}”${!savedOnly && topic === 'All' ? '' : ` in ${scope}`}${visible < matches.length ? ` · Showing ${visible}` : ''}`
      : `Showing ${visible} of ${matches.length} ${scope}`;
    syncShortcuts();
    syncSavedButtons();
    if (focus && cards[0]) cards[0].querySelector('button').focus();
  }

  function render() {
    const savedIds = savedOnly ? savedSites() : [];
    const candidates = savedOnly ? orderSavedSites(catalog, savedIds, sortSelect.value) : ordered;
    matches = rankCatalog(candidates, query, topic);
    visible = 0;
    heading.textContent = savedOnly ? 'Saved sites' : query ? 'Search results' : topic === 'All' ? 'Find your next favorite' : `${topic} websites`;
    savedFilter.setAttribute('aria-pressed', String(savedOnly));
    savedTools.hidden = !savedOnly;
    clearFilter.hidden = !filterInput.value;
    filterInput.labels[0].textContent = savedOnly ? 'Filter saved sites' : 'Filter sites';
    topicButtons[0].textContent = savedOnly ? 'All topics' : 'All sites';
    root.querySelector('#catalog-empty-message').textContent = savedOnly && savedIds.length === 0
      ? 'Save any site in the catalog to keep it here.'
      : 'No sites match. Try a simpler search or pick another topic.';
    topicButtons.forEach((button, index) => {
      const selected = catalogTopics[index] === topic;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    mix.hidden = Boolean(query) || savedOnly;
    grid.replaceChildren();
    showMore();
  }

  function filterCatalog() {
    query = filterInput.value.trim();
    render();
  }
  filterInput.addEventListener('input', event => {
    if (!event.isComposing) filterCatalog();
  });
  filterInput.addEventListener('compositionend', filterCatalog);
  clearFilter.addEventListener('click', () => {
    filterInput.value = '';
    filterCatalog();
    filterInput.focus();
  });

  sortSelect.addEventListener('change', () => {
    try { document.defaultView.localStorage.setItem(savedSortKey, sortSelect.value); } catch { /* Sorting still works. */ }
    render();
  });

  more.addEventListener('click', () => showMore({ focus: true }));
  function setSavedView(enabled) {
    savedOnly = enabled;
    filterInput.value = '';
    query = '';
    topic = 'All';
    root.dispatchEvent(new Event('catalog-reset'));
    render();
  }
  savedFilter.addEventListener('click', () => setSavedView(!savedOnly));
  root.querySelector('#reset-catalog').addEventListener('click', () => {
    root.dispatchEvent(new Event('catalog-reset'));
    savedOnly = false;
    search('');
  });
  mix.addEventListener('click', () => {
    ordered = [...catalog];
    for (let index = ordered.length - 1; index > 0; index--) {
      const swap = Math.floor(Math.random() * (index + 1));
      [ordered[index], ordered[swap]] = [ordered[swap], ordered[index]];
    }
    render();
  });

  function search(value, { reveal = true } = {}) {
    query = value.slice(0, 200).trim();
    filterInput.value = query;
    savedOnly = false;
    topic = 'All';
    render();
    if (reveal) heading.focus();
  }

  function surprise(opener) {
    const pool = catalog.filter(site => site.id !== previousSurprise);
    const site = pool[Math.floor(Math.random() * pool.length)];
    previousSurprise = site.id;
    openSite(site, opener);
  }

  render();
  return {
    search, surprise, syncShortcuts, syncSaved,
    showSavedSites() {
      if (!savedOnly) setSavedView(true);
      heading.focus();
    },
  };
}
