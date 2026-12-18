#!/usr/bin/env node
/**
 * Renders the pluralized `lobby.players` message for zero, one and multiple
 * lobby members in each supported locale and compares the result with the
 * reviewed fixtures below (issue #1195). Run via `npm run check:plural-fixtures`.
 *
 * Only the `{count, plural, ...}` form is supported here; anything else fails
 * so a new message shape cannot silently pass.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Reviewed expectations. Update these only together with a translation review.
const FIXTURES = {
  en: { key: 'lobby.players', cases: { 0: 'No players', 1: '1 player', 5: '5 players' } },
  fr: { key: 'lobby.players', cases: { 0: 'Aucun joueur', 1: '1 joueur', 5: '5 joueurs' } },
};

const lookup = (obj, dotted) =>
  dotted.split('.').reduce((node, part) => (node ? node[part] : undefined), obj);

const renderPlural = (message, count, locale) => {
  const match = message.match(/^\{count,\s*plural,\s*(.*)\}$/s);
  if (!match) {
    throw new Error(`unsupported message shape: ${message}`);
  }
  const branches = {};
  for (const [, selector, body] of match[1].matchAll(/(=\d+|zero|one|two|few|many|other)\s*\{([^{}]*)\}/g)) {
    branches[selector] = body;
  }
  const exact = branches[`=${count}`];
  const category = new Intl.PluralRules(locale).select(count);
  const body = exact ?? branches[category] ?? branches.other;
  if (body === undefined) {
    throw new Error(`no plural branch for count ${count} in ${locale}`);
  }
  return body.replaceAll('#', String(count));
};

let failed = false;
for (const [locale, { key, cases }] of Object.entries(FIXTURES)) {
  const messages = JSON.parse(
    fs.readFileSync(path.join(root, 'messages', `${locale}.json`), 'utf8'),
  );
  const message = lookup(messages, key);
  for (const [count, expected] of Object.entries(cases)) {
    let actual;
    try {
      actual = renderPlural(message, Number(count), locale);
    } catch (error) {
      actual = `<error: ${error.message}>`;
    }
    if (actual !== expected) {
      failed = true;
      console.error(`❌ ${locale} ${key} count=${count}: expected "${expected}", got "${actual}"`);
    }
  }
}

if (failed) {
  process.exit(1);
}
console.log('✅ lobby.players matches the reviewed plural fixtures in every locale');
