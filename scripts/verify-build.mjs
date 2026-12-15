// Fails if a built extension contains text Chrome refuses to load.
//
// Chrome rejects content scripts that are not "UTF-8" by its own, stricter
// rule: Unicode noncharacters (U+FDD0-FDEF, U+xFFFE/xFFFF) and a BOM count as
// invalid. A minifier can turn an escape such as `￾` into the raw
// character, and unit tests never notice because Node accepts it. Run after
// every build that is meant to be shipped.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = '.output';
const TEXT = /\.(js|css|json|html|mjs)$/;

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* walk(path);
    else yield path;
  }
}

const problems = [];
let scanned = 0;
for (const target of readdirSync(OUT).filter((d) => d.endsWith('-mv3'))) {
  for (const file of walk(join(OUT, target))) {
    if (!TEXT.test(file)) continue;
    scanned++;
    const bytes = readFileSync(file);
    if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) problems.push(`${file}: starts with a BOM`);
    let text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      problems.push(`${file}: not valid UTF-8`);
      continue;
    }
    for (const ch of text) {
      const c = ch.codePointAt(0);
      if ((c >= 0xfdd0 && c <= 0xfdef) || (c & 0xfffe) === 0xfffe) {
        problems.push(`${file}: contains noncharacter U+${c.toString(16).toUpperCase().padStart(4, '0')}`);
        break;
      }
    }
  }
}

if (problems.length > 0) {
  console.error('Build verification failed:\n  ' + problems.join('\n  '));
  process.exit(1);
}
console.log(`Build verification passed (${scanned} text files).`);
