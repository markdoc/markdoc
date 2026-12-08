import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Config, Node } from '@markdoc/markdoc';
import Markdoc from '@markdoc/markdoc';
import * as esbuild from 'esbuild';
import { Errors } from 'incur';

export const DEFAULT_SCHEMA_PATH = './markdoc';

// The same modules and extensions the Next.js plugin resolves in the schema directory
const MODULES = ['config', 'tags', 'nodes', 'functions'] as const;
const EXTENSIONS = ['.js', '.jsx', '.json', '.ts', '.tsx'];
export const MARKDOC_EXTENSIONS = ['.md', '.mdoc'];

// Components can import assets that validation never needs
const ASSETS = [
  '.css',
  '.scss',
  '.sass',
  '.less',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.avif',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
];

type Module = (typeof MODULES)[number];

// The bundle entry requires `markdoc-schema:tags` and so on
const SPECIFIER = 'markdoc-schema:';

export type Project = {
  config: Config;
  tokenizer: InstanceType<typeof Markdoc.Tokenizer>;
};

function schemaLoadFailed(message: string, cause?: unknown) {
  return new Errors.IncurError({
    code: 'SCHEMA_LOAD_FAILED',
    message,
    cause: cause instanceof Error ? cause : undefined,
  });
}

/** A path relative to `from`, with forward slashes on every platform. */
export function relative(from: string, file: string) {
  return path.relative(from, file).split(path.sep).join('/') || '.';
}

const OWN_DIR = path.dirname(fileURLToPath(import.meta.url));

// The innermost stack frame in the project's own code, mapped to its source.
// Frames after the CLI's call into the bundle belong to the caller.
function sourceLocation(error: unknown, cwd: string): string | undefined {
  const stack = error instanceof Error ? (error.stack ?? '') : '';
  for (const [, location, line, column] of stack.matchAll(
    /^\s+at (?:.* \()?(.+?):(\d+):(\d+)\)?$/gm,
  )) {
    const file = location.startsWith('file:')
      ? fileURLToPath(location)
      : location;
    if (path.dirname(file) === OWN_DIR) return;
    if (path.isAbsolute(file) && !file.split(path.sep).includes('node_modules'))
      return `${relative(cwd, file)}:${line}:${column}`;
  }
}

function isFile(file: string) {
  return fs.statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;
}

function resolveModule(schemaDir: string, name: Module): string | undefined {
  for (const base of [
    path.join(schemaDir, name),
    path.join(schemaDir, name, 'index'),
  ]) {
    for (const extension of EXTENSIONS) {
      if (isFile(base + extension)) return base + extension;
    }
  }
}

function defaultObject(value: unknown): Record<string, any> {
  if (value && Object.hasOwn(value, 'default'))
    return (value as { default: Record<string, any> }).default;
  return (value as Record<string, any>) || {};
}

// Bare imports in the bundle resolve from its location, so it is written inside
// the package that owns the schema rather than to a temporary directory.
function cacheDir(schemaDir: string, cwd: string) {
  for (let dir = schemaDir; ; dir = path.dirname(dir)) {
    if (isFile(path.join(dir, 'package.json')))
      return path.join(dir, 'node_modules', '.cache', 'markdoc');
    if (path.dirname(dir) === dir)
      return path.join(cwd, 'node_modules', '.cache', 'markdoc');
  }
}

async function loadModules(
  cwd: string,
  schemaDir: string,
  modules: Partial<Record<Module, string>>,
): Promise<Record<Module, Record<string, any>>> {
  const loaded = { config: {}, tags: {}, nodes: {}, functions: {} };
  const entries = Object.entries(modules) as [Module, string][];
  if (entries.length === 0) return loaded;

  // Each module is required lazily so that a failure can be attributed to it.
  // The plugin resolves the specifiers, which keeps file paths out of the code.
  const contents = entries
    .map(([name]) => `exports.${name} = () => require('${SPECIFIER}${name}');`)
    .join('\n');
  const schemaModules: esbuild.Plugin = {
    name: 'markdoc-schema',
    setup(build) {
      build.onResolve({ filter: new RegExp(`^${SPECIFIER}`) }, (args) => ({
        path: modules[args.path.slice(SPECIFIER.length) as Module]!,
      }));
    },
  };

  const root = cacheDir(schemaDir, cwd);
  fs.mkdirSync(root, { recursive: true });
  const dir = fs.mkdtempSync(path.join(root, 'schema-'));
  const outfile = path.join(dir, 'schema.cjs');

  try {
    try {
      await esbuild.build({
        stdin: { contents, resolveDir: schemaDir, loader: 'js' },
        bundle: true,
        platform: 'node',
        // A CommonJS bundle loads `next/link` and similar extensionless
        // subpaths, which Node's ES module resolver rejects.
        format: 'cjs',
        target: 'node22',
        packages: 'external',
        jsx: 'automatic',
        loader: Object.fromEntries(ASSETS.map((ext) => [ext, 'empty'])),
        plugins: [schemaModules],
        outfile,
        sourcemap: 'inline',
        sourcesContent: false,
        logLevel: 'silent',
      });
    } catch (error) {
      throw schemaLoadFailed(
        `Failed to bundle the schema in ${relative(cwd, schemaDir)}`,
        error,
      );
    }

    // Stack traces then name the file that threw rather than the bundle
    process.setSourceMapsEnabled(true);
    const bundle = createRequire(outfile)(outfile);
    for (const [name, file] of entries) {
      try {
        loaded[name] = defaultObject(bundle[name]());
      } catch (error) {
        const location = sourceLocation(error, cwd);
        throw schemaLoadFailed(
          `Failed to load ${relative(cwd, file)}${location ? ` (error at ${location})` : ''}`,
          error,
        );
      }
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  return loaded;
}

/** Yields the Markdoc files under `dir`, skipping `node_modules` and dot-directories. */
export async function* walk(dir: string): AsyncGenerator<string> {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!entry.name.startsWith('.') && entry.name !== 'node_modules')
        yield* walk(file);
    } else if (MARKDOC_EXTENSIONS.includes(path.extname(entry.name))) {
      yield file;
    }
  }
}

async function loadPartials(
  partialsDir: string,
  tokenizer: Project['tokenizer'],
): Promise<Record<string, Node>> {
  const partials: Record<string, Node> = {};
  if (!fs.statSync(partialsDir, { throwIfNoEntry: false })?.isDirectory())
    return partials;

  for await (const file of walk(partialsDir)) {
    const source = await fs.promises.readFile(file, 'utf8');
    const name = relative(partialsDir, file);
    partials[name] = Markdoc.parse(tokenizer.tokenize(source), { file: name });
  }
  return partials;
}

/**
 * Loads a project's schema the way `@markdoc/next.js` does: the `config`,
 * `tags`, `nodes`, and `functions` modules in the schema directory, and the
 * partials in its `partials` directory.
 */
export async function loadProject(
  cwd: string,
  schemaPath = DEFAULT_SCHEMA_PATH,
): Promise<Project> {
  const schemaDir = path.resolve(cwd, schemaPath);
  // The Next.js plugin's default options
  const tokenizer = new Markdoc.Tokenizer({ allowComments: true });

  const exists = fs
    .statSync(schemaDir, { throwIfNoEntry: false })
    ?.isDirectory();
  // Like the Next.js plugin, only a schema path that was asked for has to exist
  if (!exists && path.resolve(cwd, DEFAULT_SCHEMA_PATH) !== schemaDir)
    throw schemaLoadFailed(`Schema directory not found: ${schemaPath}`);

  const modules: Partial<Record<Module, string>> = {};
  if (exists) {
    for (const name of MODULES) {
      const file = resolveModule(schemaDir, name);
      if (file) modules[name] = file;
    }
  }

  const { config, tags, nodes, functions } = await loadModules(
    cwd,
    schemaDir,
    modules,
  );
  const schema: Config = { tags, nodes, functions, ...config };
  const partials = await loadPartials(
    path.join(schemaDir, 'partials'),
    tokenizer,
  );

  return {
    config: { ...schema, partials: { ...partials, ...schema.partials } },
    tokenizer,
  };
}
