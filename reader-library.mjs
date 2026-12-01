import {findReaderArticle, readerArticles} from './reader.mjs';

const typeLabels = {guide: 'Guide', poem: 'Poem', excerpt: 'Excerpt'};
const textSizes = {standard: 'Standard', large: 'Large', 'extra-large': 'Extra large'};
const textSizeKey = 'turbobrowser-reader-text-size';
const previewCount = 4;

function searchWords(value) {
  return value.toLowerCase().normalize('NFKD').replace(/\p{M}+/gu, '').match(/[\p{L}\p{N}]+/gu) || [];
}

export function createReaderLibrary({root, dialog}) {
  const document = root.ownerDocument;
  let returnFocus;
  let expanded = false;
  let textSize = 'standard';
  try {
    const saved = document.defaultView.localStorage.getItem(textSizeKey);
    if (Object.hasOwn(textSizes, saved)) textSize = saved;
  } catch {
    // Reading continues when the browser denies storage access.
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function button(className, text) {
    const node = element('button', className, text);
    node.type = 'button';
    return node;
  }

  function metadata(article) {
    return `${typeLabels[article.type]} · ${article.minutes} min`;
  }

  function select(options) {
    const node = element('select');
    for (const [value, label] of options) {
      const option = element('option', '', label);
      option.value = value;
      node.append(option);
    }
    return node;
  }

  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    if (returnFocus?.isConnected) returnFocus.focus({preventScroll: true});
    returnFocus = undefined;
  });

  function open(id, opener = document.activeElement) {
    const article = findReaderArticle(id);
    if (!article) return false;
    if (!dialog.open) returnFocus = opener;

    const toolbar = element('div', 'reader-toolbar');
    const close = button('reader-close', 'Close');
    close.addEventListener('click', () => dialog.close());
    const sizeLabel = element('label', 'reader-size');
    const size = select(Object.entries(textSizes));
    size.value = textSize;
    dialog.dataset.textSize = textSize;
    size.addEventListener('change', () => {
      textSize = size.value;
      dialog.dataset.textSize = textSize;
      try { document.defaultView.localStorage.setItem(textSizeKey, textSize); } catch {
        // Keep the current preference in memory when storage is unavailable.
      }
    });
    sizeLabel.append(element('span', '', 'Text size'), size);
    const actions = element('div', 'reader-toolbar-actions');
    actions.append(sizeLabel, close);
    toolbar.append(element('span', 'reader-meta', metadata(article)), actions);

    const page = element('article', 'reader-page');
    const title = element('h2', 'reader-title', article.title);
    title.id = 'reader-dialog-title';
    title.tabIndex = -1;
    const author = element('p', 'reader-byline', `By ${article.author}`);
    const content = element('div', 'reader-content');
    if (article.type === 'poem') content.classList.add('reader-verse');
    for (const paragraph of article.paragraphs) {
      content.append(element('p', '', paragraph));
    }

    const source = element('footer', 'reader-source');
    const link = element('a', 'reader-source-link', `Open ${article.source}`);
    link.href = article.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.referrerPolicy = 'no-referrer';
    link.append(element('span', 'reader-new-tab', ' (new tab)'));
    source.append(element('p', 'reader-credit', article.attribution), link);
    page.append(title, author, content, source);
    dialog.replaceChildren(toolbar, page);
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    title.focus({preventScroll: true});
    return true;
  }

  function render() {
    const heading = element('div', 'reader-heading');
    const title = element('h2', '', 'Read here');
    title.id = 'reader-library-title';
    heading.append(title, element('p', '', 'Short guides and public-domain classics you can read inside TurboBrowser.'));

    const filters = element('div', 'reader-filters');
    const searchLabel = element('label', 'reader-search');
    const search = element('input');
    search.type = 'search';
    search.autocomplete = 'off';
    search.placeholder = 'Title, author, or source';
    search.maxLength = 120;
    searchLabel.append(element('span', '', 'Find a read'), search);
    const topicLabel = element('label', 'reader-topic');
    const topics = [...new Set(readerArticles.map(article => article.category))].sort();
    const topic = select([['', 'All topics'], ...topics.map(name => [name, name])]);
    topicLabel.append(element('span', '', 'Topic'), topic);
    const clear = button('reader-clear', 'Clear filters');
    filters.append(searchLabel, topicLabel, clear);

    const status = element('p', 'reader-status');
    status.setAttribute('role', 'status');
    const grid = element('div', 'reader-grid');
    grid.id = 'reader-library-grid';
    const cards = readerArticles.map(article => {
      const card = element('article', 'reader-card');
      card.dataset.type = article.type;
      const cardHeading = element('h3', 'reader-card-title');
      const read = button('reader-open', article.title);
      read.addEventListener('click', () => open(article.id, read));
      cardHeading.append(read);
      card.append(
        element('p', 'reader-meta', metadata(article)),
        cardHeading,
        element('p', 'reader-summary', article.summary),
        element('p', 'reader-card-source', article.type === 'guide' ? article.source : article.author)
      );
      grid.append(card);
      const searchText = searchWords([
        article.title, article.author, article.source, article.category, typeLabels[article.type]
      ].join(' ')).join(' ');
      return {article, card, read, searchText};
    });

    const toggle = button('reader-toggle', '');
    toggle.setAttribute('aria-controls', grid.id);
    function updateVisibility() {
      const terms = searchWords(search.value);
      const filtering = Boolean(terms.length || topic.value);
      let matches = 0;
      for (const {article, card, searchText} of cards) {
        const matchesTopic = !topic.value || article.category === topic.value;
        const matchesQuery = terms.every(term => searchText.includes(term));
        const available = matchesTopic && matchesQuery;
        if (available) matches += 1;
        card.hidden = !available || (!filtering && !expanded && matches > previewCount);
      }
      clear.hidden = !search.value && !topic.value;
      toggle.hidden = filtering || cards.length <= previewCount;
      toggle.setAttribute('aria-expanded', String(expanded));
      toggle.textContent = expanded ? 'Show fewer reads' : `Show all ${cards.length} reads`;
      if (!matches) status.textContent = 'No reads match your filters.';
      else if (filtering) status.textContent = `${matches} ${matches === 1 ? 'read' : 'reads'} found.`;
      else if (expanded || matches <= previewCount) status.textContent = `${matches} reads.`;
      else status.textContent = `Showing ${previewCount} of ${matches} reads.`;
    }
    search.addEventListener('input', updateVisibility);
    topic.addEventListener('change', updateVisibility);
    clear.addEventListener('click', () => {
      search.value = '';
      topic.value = '';
      search.focus();
      updateVisibility();
    });
    toggle.addEventListener('click', () => {
      expanded = !expanded;
      updateVisibility();
      if (expanded) cards[previewCount]?.read.focus();
    });
    updateVisibility();
    root.replaceChildren(heading, filters, status, grid, toggle);
  }

  return {open, render};
}
