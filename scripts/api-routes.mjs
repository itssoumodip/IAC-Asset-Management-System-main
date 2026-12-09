import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = path.join(root, 'apps/api/src');
const outputFile = path.join(root, 'docs/API_ROUTE_INDEX.md');
const checkOnly = process.argv.includes('--check');
const methodPattern = /@(Get|Post|Put|Patch|Delete|Options|Head|All)\s*\(([^)]*)\)/g;
const controllerPattern = /@Controller\s*(?:\(([^)]*)\))?/g;
const stringPattern = /['"]([^'"]+)['"]/g;
const files = (await readdir(sourceDir)).filter((name) => name.endsWith('.ts')).sort();
const routes = [];
let decorators = 0;

for (const name of files) {
  const source = await readFile(path.join(sourceDir, name), 'utf8');
  const controllers = [...source.matchAll(controllerPattern)];
  for (let i = 0; i < controllers.length; i++) {
    const current = controllers[i];
    const start = current.index + current[0].length;
    const end = controllers[i + 1]?.index ?? source.length;
    const body = source.slice(start, end);
    const base = [...(current[1] ?? '').matchAll(stringPattern)][0]?.[1]?.replace(/^\/+|\/+$/g, '') ?? '';
    for (const method of body.matchAll(methodPattern)) {
      decorators++;
      const paths = [...method[2].matchAll(stringPattern)].map((match) => match[1]);
      const tails = paths.length ? paths : [''];
      for (const value of tails) {
        const tail = value.replace(/^\/+|\/+$/g, '');
        const routePath = ['/api/v1', base, tail].filter(Boolean).join('/').replace(/\/+/g, '/');
        routes.push({ source: name, method: method[1].toUpperCase(), path: routePath });
      }
    }
  }
}

const lines = [
  '# Registered API Route Index',
  '',
  'Generated from NestJS controller and HTTP method decorators in `apps/api/src`. Paths are mounted under `/api/v1`; dynamic segments are shown with `:name`. This index lists registered method/path pairs and does not replace the access and payload contracts in [API.md](API.md).',
  '',
  '| Source module | Method | Path |',
  '|---|---|---|',
  ...routes.map(({ source, method, path: routePath }) => `| ${source} | ${method} | ${routePath} |`),
  '',
  `${routes.length} registered method/path pairs from ${decorators} source HTTP decorators; multi-path decorators are expanded into separate rows.`,
  '',
];
const generated = lines.join('\n');

if (checkOnly) {
  const current = await readFile(outputFile, 'utf8').catch(() => '');
  if (current.replace(/\r\n/g, '\n') !== generated) {
    process.stderr.write('API route index is stale. Run npm run api:routes.\n');
    process.exitCode = 1;
  } else {
    process.stdout.write(`API route index is current (${routes.length} method/path pairs).\n`);
  }
} else {
  await writeFile(outputFile, generated, 'utf8');
  process.stdout.write(`Wrote API route index (${routes.length} method/path pairs).\n`);
}
