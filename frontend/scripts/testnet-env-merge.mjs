// #1208: merge managed testnet settings into a local .env file while
// preserving unrelated entries and custom local values.
//
// Managed settings come from deployments/testnet.json and always replace the
// local value. Settings that are not managed keep their existing local value
// (for example a custom NEXT_PUBLIC_API_URL), and extra local entries are kept.

const ASSIGNMENT = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/;

export const unquote = (raw) => {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\(["\\])/g, '$1');
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
};

export const quote = (value) => `"${value.replace(/(["\\])/g, '\\$1')}"`;

/** Parses assignments from .env text into a Map. Later keys win. */
export const parseEnv = (text) => {
  const values = new Map();
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(ASSIGNMENT);
    if (match) values.set(match[1], unquote(match[2]));
  }
  return values;
};

/**
 * Builds the new .env text from a template, the existing local file and the
 * managed values from the deployment manifest.
 *
 * @param {object} input
 * @param {string} input.templateText   contents of frontend/.env.example
 * @param {string} [input.existingText] contents of the current .env.local
 * @param {Map<string, string>} input.managed manifest values keyed by env name
 * @returns {string}
 */
export const mergeEnv = ({ templateText, existingText = '', managed }) => {
  const existing = parseEnv(existingText);
  const lines = [];
  const written = new Set();

  for (const line of templateText.split(/\r?\n/)) {
    const match = line.match(ASSIGNMENT);
    if (!match) {
      lines.push(line);
      continue;
    }
    const [, key, templateValue] = match;
    // A template can mention a key twice; write it once.
    if (written.has(key)) continue;
    written.add(key);
    const value =
      managed.get(key) ?? existing.get(key) ?? unquote(templateValue);
    lines.push(`${key}=${quote(value)}`);
  }

  const extraKeys = new Set([
    ...[...existing.keys()].filter((key) => !written.has(key)),
    ...[...managed.keys()].filter((key) => !written.has(key)),
  ]);
  if (extraKeys.size > 0) {
    lines.push('', '# Preserved from the previous .env.local');
    for (const key of extraKeys) {
      const value = managed.get(key) ?? existing.get(key);
      lines.push(`${key}=${quote(value)}`);
    }
  }

  return `${lines.join('\n')}\n`;
};
