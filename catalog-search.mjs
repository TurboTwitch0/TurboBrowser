import { catalog } from './catalog.mjs';
import { create, insertMultiple, search } from './vendor/orama.mjs';

export const catalogTopics = Object.freeze(['All', 'Design', 'Technology', 'Learning', 'Culture', 'Tools', 'Nature']);

const apostrophes = /['\u2018\u2019\u02BC]/g;
const schema = { title: 'string', domain: 'string', tags: 'string', category: 'string', description: 'string' };
const boost = { title: 5, domain: 4, tags: 3, category: 2, description: 1 };
const bundledSites = new Set(catalog);
let bundledIndex;

function searchWords(value) {
  return value.normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(apostrophes, '')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) || [];
}

function singular(word) {
  if (word.length < 4) return word;
  if (/[^aeiou]ies$/.test(word)) return word.slice(0, -3) + 'y';
  if (/(?:ss|sh|ch|x|z)es$/.test(word)) return word.slice(0, -2);
  if (/[^siu]s$/.test(word)) return word.slice(0, -1);
  return word;
}

function normalizedField(value) {
  const words = searchWords(value);
  const separated = value.replace(apostrophes, ' ');
  const aliases = separated === value ? [] : searchWords(separated).filter(word => word.length >= 3);
  return { words: [...new Set([...words, ...aliases])], phrase: words.join(' '), compact: words.join('') };
}

function indexText(words) {
  return [...new Set([...words, ...words.map(singular)])].join(' ');
}

function buildIndex(sites) {
  const db = create({
    schema,
    sort: { enabled: false },
    components: {
      // The field text and query variants are already split into normalized Unicode words.
      tokenizer: { language: 'english', tokenize: text => [...new Set(text.split(' ').filter(Boolean))] },
    },
  });
  const entries = sites.map(site => {
    const values = { title: site.name, domain: site.domain, tags: site.tags.join(' '), category: site.category, description: site.description };
    const fields = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, normalizedField(value)]));
    const { title, domain, tags } = fields;
    const document = Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, indexText(field.words)]));
    document.title += ` ${title.compact}`;
    return {
      site, document, title, domain,
      words: [...new Set(Object.values(fields).flatMap(field => field.words))],
      typoWords: [...new Set([...title.words, ...domain.words, ...tags.words])],
    };
  });
  insertMultiple(db, entries.map(({ document }, index) => ({ ...document, id: String(index) })));
  return { db, entries };
}

function exactPriority(entry, phrase) {
  if (phrase === entry.title.phrase) return 4;
  if (phrase === entry.domain.phrase) return 3;
  if (phrase === entry.title.compact) return 2;
  if (phrase.includes(' ') && ` ${entry.title.phrase} `.includes(` ${phrase} `)) return 1;
  return 0;
}

function matchesWord(word, term) {
  return word === term || singular(word) === singular(term) || (term.length >= 3 && word.startsWith(term));
}

// Allow one insertion, deletion, substitution, or adjacent transposition in a longer word.
function isOneTypo(word, term) {
  if (term.length < 5 || word[0] !== term[0] || Math.abs(word.length - term.length) > 1) return false;
  const [shorter, longer] = word.length < term.length ? [word, term] : [term, word];
  let firstDifference = 0;
  while (firstDifference < shorter.length && shorter[firstDifference] === longer[firstDifference]) firstDifference++;
  if (shorter.length !== longer.length) return shorter.slice(firstDifference) === longer.slice(firstDifference + 1);
  if (firstDifference === shorter.length) return false;
  if (shorter.slice(firstDifference + 1) === longer.slice(firstDifference + 1)) return true;
  return shorter[firstDifference] === longer[firstDifference + 1]
    && shorter[firstDifference + 1] === longer[firstDifference]
    && shorter.slice(firstDifference + 2) === longer.slice(firstDifference + 2);
}

function matchesTerms(entry, terms, allowTypo) {
  const unmatched = terms.filter(term => !entry.words.some(word => matchesWord(word, term)));
  return !unmatched.length || (allowTypo && unmatched.length === 1
    && entry.typoWords.some(word => isOneTypo(word, unmatched[0])));
}

function searchVariants(terms, allowTypo) {
  const variants = new Set([...terms, ...terms.map(singular)]);
  if (allowTypo) {
    // Orama's edit distance counts a transposition as two edits. Include adjacent swaps.
    for (const term of terms) {
      if (term.length < 5 || term.length > 40) continue;
      for (let index = 1; index < term.length - 1; index++) {
        variants.add(term.slice(0, index) + term[index + 1] + term[index] + term.slice(index + 2));
      }
    }
  }
  return [...variants].join(' ');
}

export function rankCatalog(sites, query = '', topic = 'All') {
  const candidates = topic === 'All' ? [...sites] : sites.filter(site => site.category === topic);
  if (!query.trim()) return candidates;
  const words = searchWords(query);
  if (!words.length || !candidates.length) return [];

  const index = candidates.every(site => bundledSites.has(site))
    ? (bundledIndex ??= buildIndex(catalog)) : buildIndex(candidates);
  const candidateOrder = new Map(candidates.map((site, position) => [site, position]));
  const phrase = words.join(' ');
  const terms = [...new Set(words)];

  function findMatches(allowTypo = false) {
    const { hits } = search(index.db, {
      term: searchVariants(terms, allowTypo), boost, limit: index.entries.length, tolerance: allowTypo ? 1 : 0,
    });
    // Relevance comes from Orama. These guards enforce the catalog's scope and match policy.
    const matches = [];
    for (const hit of hits) {
      const entry = index.entries[Number(hit.id)];
      if (!candidateOrder.has(entry.site)) continue;
      const priority = exactPriority(entry, phrase);
      if (priority || matchesTerms(entry, terms, allowTypo)) {
        matches.push({ site: entry.site, priority, score: hit.score, order: candidateOrder.get(entry.site) });
      }
    }
    return matches.sort((a, b) => b.priority - a.priority || b.score - a.score || a.order - b.order)
      .map(match => match.site);
  }

  const matches = findMatches();
  return matches.length ? matches : findMatches(true);
}
