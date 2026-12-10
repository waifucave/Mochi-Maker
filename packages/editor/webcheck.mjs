// The editor's web build (dist/, released as mochi-maker-web.zip) must name every file of its own
// by a relative path, so that it works from any folder of a web server and inside another app.
// Vite's `base: './'` makes it so; this check refuses a build where anything names a path from the
// root of the site:
//
// - in HTML: a `src`, `href`, `srcset`, `poster` or `action` value that starts with `/`, quoted
//   with " or ' or not quoted (this also refuses `//host/...`, a file from another site);
// - in CSS: `url(/...)`, `url("/...")`, `url('/...')` and `@import "/..."`;
// - in JavaScript: a string that starts with `/assets/`, the build's own folder named from the
//   root.
//
//   node webcheck.mjs [dist]    prints each problem as a workflow error, and exits 1 if any
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const HTML = /\b(src|href|srcset|poster|action)\s*=\s*(["']?)\s*\//gi;
const CSS_URL = /url\(\s*(["']?)\s*\//gi;
const CSS_IMPORT = /@import\s+(["'])\s*\//gi;
const JS = /(["'`])\/assets\//g;

/** The problems with one file's text: `name` is its path in the build. */
export function rootPaths(name, text) {
  const found = [];
  const add = (re, what) => {
    for (const m of text.matchAll(re)) {
      const line = text.slice(0, m.index).split('\n').length;
      found.push(`${name}:${line}: ${what} names a path from the root (${m[0].trim()}…)`);
    }
  };
  if (/\.html?$/i.test(name)) add(HTML, 'an attribute');
  if (/\.css$/i.test(name)) {
    add(CSS_URL, 'url()');
    add(CSS_IMPORT, '@import');
  }
  if (/\.m?js$/i.test(name)) add(JS, 'a string');
  return found;
}

/** The problems in a whole build folder (none when every path is relative). */
export function checkBuild(dir) {
  const problems = [];
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else
        problems.push(
          ...rootPaths(relative(dir, p).split('\\').join('/'), readFileSync(p, 'utf8')),
        );
    }
  };
  walk(dir);
  if (!problems.length && !statSync(join(dir, 'index.html'), { throwIfNoEntry: false }))
    problems.push('index.html is not at the top of the build.');
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ?? fileURLToPath(new URL('dist', import.meta.url));
  const problems = checkBuild(dir);
  for (const p of problems) console.log(`::error::${p}`);
  if (problems.length) {
    console.log("The web build needs relative paths (vite.config.ts: base './').");
    process.exit(1);
  }
  console.log(`${dir}: every path is relative.`);
}
