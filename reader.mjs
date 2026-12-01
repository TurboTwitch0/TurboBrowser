import {articleContent} from './reader-content.mjs';

const wordsPerMinute = 220;

export const readerArticles = articleContent.map(article => ({
  ...article,
  minutes: Math.max(1, Math.ceil(article.paragraphs.join(' ').trim().split(/\s+/u).length / wordsPerMinute))
}));

export function findReaderArticle(id) {
  return readerArticles.find(article => article.id === id);
}

export function readerArticlesForSite(siteId) {
  if (!siteId) return [];
  return readerArticles.filter(article => article.siteId === siteId);
}
