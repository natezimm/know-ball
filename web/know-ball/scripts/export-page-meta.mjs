// Node 26 reads the route declarations without loading the lazy Angular components.
// Only public, fixed paths get a server-rendered canonical and a place in the sitemap.
import { readFile, writeFile } from 'node:fs/promises';
import { routes } from '../src/app/app.routes.ts';

const dist = new URL('../dist/know-ball/browser/', import.meta.url);
const pages = {};
for (const { path, title, data, redirectTo } of routes) {
  if (redirectTo || data?.noindex) continue;
  if (typeof title !== 'string' || !/^[a-z0-9/-]*$/.test(path)) throw new Error(`Missing page metadata for ${path}`);
  pages['/' + path] = { title, description: data?.description };
}

const sitemap = await readFile(new URL('sitemap.xml', dist), 'utf8');
const listed = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]).sort();
const expected = Object.keys(pages).map((path) => 'https://knowball.nathanzimmerman.com' + path).sort();
if (JSON.stringify(listed) !== JSON.stringify(expected)) throw new Error('The sitemap must match the public routes in app.routes.ts');
await writeFile(new URL('page-meta.json', dist), JSON.stringify(pages));
