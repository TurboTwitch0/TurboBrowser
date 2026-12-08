export const maxReaderFileBytes = 2 * 1024 * 1024;
export class ReaderImportError extends Error {}

const maxReaderElements = 12000;
const maxTextParagraphs = 5000;
const htmlNamespace = 'http://www.w3.org/1999/xhtml';
const removableElements = new Set([
  'audio', 'base', 'button', 'canvas', 'embed', 'form', 'frame', 'frameset',
  'iframe', 'img', 'input', 'link', 'meta', 'noscript', 'object', 'picture',
  'portal', 'script', 'select', 'source', 'style', 'template', 'textarea',
  'title', 'track', 'video'
]);
const blockElements = new Set([
  'article', 'blockquote', 'dd', 'div', 'dl', 'dt', 'figcaption', 'figure',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'main', 'ol', 'p', 'pre',
  'section', 'table', 'td', 'th', 'tr', 'ul'
]);

function singleLine(text, limit) {
  return (text || '').replace(/\s+/gu, ' ').trim().slice(0, limit);
}

function articleParagraphs(element) {
  const paragraphs = [];
  let pending = [];

  function flush() {
    const paragraph = pending.join('').replace(/ +/g, ' ').replace(/ *\n */g, '\n').trim();
    if (paragraph) paragraphs.push(paragraph);
    pending = [];
  }

  function visit(node) {
    if (node.nodeType === node.TEXT_NODE) {
      pending.push(node.nodeValue.replace(/\s+/gu, ' '));
    } else if (node.nodeType === node.ELEMENT_NODE) {
      const block = blockElements.has(node.localName);
      if (block) flush();
      if (node.localName === 'br') pending.push('\n');
      for (const child of node.childNodes) visit(child);
      if (block) flush();
    }
  }

  visit(element);
  flush();
  return paragraphs;
}

async function readHtml(text, document, fallbackTitle) {
  // Templates parse into an inert document. Nothing from the file is inserted
  // into the active document, and we strip resource elements and attributes
  // before moving the remaining content into the detached Readability document.
  const template = document.createElement('template');
  template.innerHTML = text;
  const fragment = template.content;
  const originalTitle = singleLine(fragment.querySelector('title')?.textContent, 200);
  const heading = fragment.querySelector('article h1, main h1') || fragment.querySelector('h1');
  const documentTitle = originalTitle || singleLine(heading?.textContent, 200) || fallbackTitle;
  const originalAuthor = singleLine(fragment.querySelector('meta[name="author" i]')?.getAttribute('content'), 100);
  const elements = fragment.querySelectorAll('*');
  if (elements.length > maxReaderElements) {
    throw new ReaderImportError('This file contains too many page elements. Try saving a simpler HTML or text copy.');
  }
  for (const element of elements) {
    if (element.namespaceURI !== htmlNamespace || removableElements.has(element.localName)) {
      element.remove();
      continue;
    }
    for (const attribute of [...element.attributes]) {
      // Readability can interpret attributes on figures as image sources.
      if (element.localName === 'figure' || (attribute.name !== 'class' && attribute.name !== 'id')) {
        element.removeAttributeNode(attribute);
      }
    }
  }

  const articleDocument = document.implementation.createHTMLDocument(documentTitle);
  articleDocument.body.append(fragment);
  const {Readability} = await import('./vendor/readability.mjs');
  const extracted = new Readability(articleDocument, {
    maxElemsToParse: maxReaderElements + 6,
    charThreshold: 150,
    serializer: element => element
  }).parse();

  return {
    title: singleLine(extracted?.title, 200) || documentTitle,
    author: singleLine(extracted?.byline, 100) || originalAuthor,
    paragraphs: extracted?.content ? articleParagraphs(extracted.content) : []
  };
}

function readText(text, title) {
  const blocks = text.replace(/\r\n?/g, '\n').trim().split(/\n(?:[ \t]*\n)+/, maxTextParagraphs + 1);
  if (blocks.length > maxTextParagraphs) {
    throw new ReaderImportError('This file contains too many paragraphs. Choose a shorter text file.');
  }
  return { title, author: '', paragraphs: blocks.map(part => part.trim()).filter(Boolean) };
}

export async function importReaderFile(file, document) {
  const extension = file?.name?.match(/\.(html?|txt)$/i)?.[1].toLowerCase();
  if (!extension) throw new ReaderImportError('Choose an HTML, HTM, or TXT file.');
  if (file.size > maxReaderFileBytes) throw new ReaderImportError('Choose a file no larger than 2 MB.');
  const text = await file.text();
  const fallbackTitle = singleLine(file.name.replace(/\.(html?|txt)$/i, ''), 200) || 'Imported article';
  const article = extension === 'txt'
    ? readText(text, fallbackTitle)
    : await readHtml(text, document, fallbackTitle);

  if (!article.paragraphs.length) {
    throw new ReaderImportError('No article text was found. Try a saved article page or a text file.');
  }
  const words = article.paragraphs.join(' ').split(/\s+/u).length;
  return {
    ...article,
    type: 'imported',
    minutes: Math.max(1, Math.ceil(words / 220)),
    attribution: 'Imported from a local file. This copy stays in this tab.'
  };
}
