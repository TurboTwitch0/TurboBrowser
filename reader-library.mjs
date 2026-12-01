import {findReaderArticle, readerArticles} from './reader.mjs';

const typeLabels = {guide: 'Guide', poem: 'Poem', excerpt: 'Excerpt'};
const previewCount = 4;

export function createReaderLibrary({root, dialog}) {
  const document = root.ownerDocument;
  let returnFocus;
  let expanded = false;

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
    toolbar.append(element('span', 'reader-meta', metadata(article)), close);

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
      return card;
    });

    const toggle = button('reader-toggle', '');
    toggle.setAttribute('aria-controls', grid.id);
    function updateVisibility() {
      cards.forEach((card, index) => { card.hidden = !expanded && index >= previewCount; });
      toggle.setAttribute('aria-expanded', String(expanded));
      toggle.textContent = expanded ? 'Show fewer reads' : `Show all ${cards.length} reads`;
    }
    toggle.addEventListener('click', () => {
      expanded = !expanded;
      updateVisibility();
      if (expanded) cards[previewCount].querySelector('button').focus();
    });
    updateVisibility();
    root.replaceChildren(heading, grid, toggle);
  }

  return {open, render};
}
