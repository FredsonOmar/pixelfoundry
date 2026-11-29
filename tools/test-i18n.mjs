// i18n: language detection, placeholder parity, interpolation and persistence.
import { readFileSync } from 'node:fs';
import {
  LANGUAGES, LANGUAGE_KEY, applyTranslations, getLanguage, loadLanguage, normalizeLanguage,
  onLanguageChange, setLanguage, t, translationInventory,
} from '../js/i18n.js';

const failures = [];
const check = (label, ok, detail = '') => { if (!ok) failures.push(`${label}${detail ? ` — ${detail}` : ''}`); };
const placeholders = (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

check('two languages ship', LANGUAGES.length === 2 && LANGUAGES[1].id === 'pt-BR');
check('pt variants normalize', normalizeLanguage('pt') === 'pt-BR' && normalizeLanguage('PT-br') === 'pt-BR');
check('other languages fall back to en', normalizeLanguage('fr-FR') === 'en' && normalizeLanguage('') === 'en');

const inventory = translationInventory();
check('dictionary is not empty', inventory.length > 100, String(inventory.length));
const missing = inventory.filter((entry) => !entry.en || !entry.pt);
check('every message has both languages', missing.length === 0, missing.map((entry) => entry.key).join(' | '));
const mismatched = inventory.filter((entry) => placeholders(entry.en) !== placeholders(entry.pt));
check('placeholders match across languages', mismatched.length === 0,
  mismatched.map((entry) => `${entry.key}: ${entry.en} / ${entry.pt}`).join(' | '));

// Every key referenced by the static markup must exist, including aria labels.
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const markupKeys = new Set(
  [...html.matchAll(/data-i18n(?:-title|-placeholder|-aria-label)?="([^"]+)"/g)].map((m) => m[1]),
);
const unknownMarkupKeys = [...markupKeys].filter((key) => !inventory.some((entry) => entry.key === key));
check('every markup i18n key exists', unknownMarkupKeys.length === 0, unknownMarkupKeys.join(' | '));

check('english lookup', t('Open…') === 'Open…');
check('pt lookup with language argument', t('Open…', {}, 'pt-BR') === 'Abrir…');
check('unknown keys fall back to the key', t('Not a real key') === 'Not a real key');
check('missing interpolation keeps the token', t('{count} frame(s) · {w} × {h} px · {mp} MP total', { count: 4 }) === '4 frame(s) · {w} × {h} px · {mp} MP total');
check('pt interpolation', t('{n} colours', { n: 16 }, 'pt-BR') === '16 cores');

const store = new Map();
const storage = {
  getItem: (key) => store.get(key) ?? null,
  setItem: (key, value) => store.set(key, value),
};
store.set(LANGUAGE_KEY, 'pt-BR');
check('saved language loads', loadLanguage(storage) === 'pt-BR');
store.set(LANGUAGE_KEY, 'klingon');
check('invalid saved language falls back', loadLanguage(storage) === 'en');

const changes = [];
const off = onLanguageChange((lang) => changes.push(lang));
check('setLanguage persists', setLanguage('pt', storage) === 'pt-BR' && storage.getItem(LANGUAGE_KEY) === 'pt-BR');
check('listeners receive the new language', changes.join(',') === 'pt-BR', changes.join(','));
check('active language updates', getLanguage() === 'pt-BR');
off();
setLanguage('en', storage);
check('unsubscribed listener is not called', changes.length === 1);

const elements = {
  text: { textContent: '', getAttribute: (name) => (name === 'data-i18n' ? 'Open…' : null) },
  title: { textContent: '', setAttribute(name, value) { this[name] = value; }, getAttribute: () => 'Open…' },
  placeholder: { textContent: '', setAttribute(name, value) { this[name] = value; }, getAttribute: () => 'Name' },
  aria: { textContent: '', setAttribute(name, value) { this[name] = value; }, getAttribute: () => 'Language' },
};
const fakeRoot = {
  querySelectorAll(selector) {
    if (selector === '[data-i18n]') return [elements.text];
    if (selector === '[data-i18n-title]') return [elements.title];
    if (selector === '[data-i18n-placeholder]') return [elements.placeholder];
    if (selector === '[data-i18n-aria-label]') return [elements.aria];
    return [];
  },
};
applyTranslations(fakeRoot, 'pt-BR');
check('text nodes are translated', elements.text.textContent === 'Abrir…', elements.text.textContent);
check('title attributes are translated', elements.title.title === 'Abrir…', elements.title.title);
check('placeholders are translated', elements.placeholder.placeholder === 'Nome', elements.placeholder.placeholder);
check('aria labels are translated', elements.aria['aria-label'] === 'Idioma', elements.aria['aria-label']);

if (failures.length) {
  console.error(`i18n: ${failures.length} check(s) failed`);
  for (const line of failures) console.error('  ' + line);
  process.exit(1);
}
console.log(`i18n: ${inventory.length} messages, both languages, placeholders and persistence verified`);
