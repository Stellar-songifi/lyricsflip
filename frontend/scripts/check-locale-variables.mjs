#!/usr/bin/env node
/**
 * Fails when a French message uses different interpolation variables than the
 * English message it translates (issue #1194). A renamed placeholder such as
 * `{score}` -> `{points}` would otherwise render the raw `{score}` text for
 * French players during timed play.
 *
 * Run via `npm run check:locale-variables`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const flatten = (obj, prefix = '') =>
  Object.entries(obj).flatMap(([key, value]) => {
    const full = prefix ? `${prefix}.${key}` : key;
    return value && typeof value === 'object' && !Array.isArray(value)
      ? flatten(value, full)
      : [[full, value]];
  });

const read = (locale) => {
  const raw = fs.readFileSync(path.join(root, 'messages', `${locale}.json`), 'utf8');
  return new Map(flatten(JSON.parse(raw)).filter(([, value]) => typeof value === 'string'));
};

// Variable names in ICU / next-intl messages: `{name}`, `{name, plural, ...}`.
// Plural and select branch bodies are not variables, so only the leading
// name of each `{...}` group is collected.
const variablesOf = (message) => {
  const names = new Set();
  for (const match of message.matchAll(/\{\s*([A-Za-z_][\w]*)\s*(?=[,}])/g)) {
    names.add(match[1]);
  }
  return names;
};

const en = read('en');
const fr = read('fr');
const problems = [];

for (const [key, enMessage] of en) {
  if (!fr.has(key)) continue; // missing keys are reported by check:i18n
  const enVars = variablesOf(enMessage);
  const frVars = variablesOf(fr.get(key));
  const onlyEn = [...enVars].filter((name) => !frVars.has(name));
  const onlyFr = [...frVars].filter((name) => !enVars.has(name));
  for (const name of onlyEn) {
    problems.push(`  - ${key}: variable {${name}} is in en.json but missing from fr.json`);
  }
  for (const name of onlyFr) {
    problems.push(`  - ${key}: variable {${name}} is in fr.json but missing from en.json`);
  }
}

if (problems.length > 0) {
  console.error('❌ messages/fr.json interpolation variables do not match messages/en.json:');
  problems.forEach((line) => console.error(line));
  process.exit(1);
}

console.log('✅ messages/fr.json uses the same interpolation variables as messages/en.json');
