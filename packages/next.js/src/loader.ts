import fs = require('fs');
import path = require('path');
import Markdoc = require('@markdoc/markdoc');
import yaml = require('js-yaml');
import { findPages, MARKDOWN_ROUTE_DIR } from './markdown';
import type { LoaderContext } from './types';

const DEFAULT_SCHEMA_PATH = './markdoc';

function relativeResource(
  directory: string | false | undefined,
  resource: string
): string | undefined {
  if (!directory) return;
  const relative = path.relative(directory, resource);
  if (
    path.isAbsolute(relative) ||
    relative === '..' ||
    relative.startsWith(`..${path.sep}`)
  )
    return;
  return relative.split(path.sep).join('/');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function getRelativeImportPath(from: string, to: string): string {
  const relative = path.relative(path.dirname(from), to);
  if (!relative) {
    return './';
  }

  // Module specifiers must use forward slashes on all platforms.
  // Backslashes (or escaped versions) cause different loader output per OS
  // and are not treated as path delimiters by bundlers.
  const request = relative.split(path.sep).join(path.posix.sep);
  return request.startsWith('.') ? request : `./${request}`;
}

const UNSAFE_CHARACTERS: Record<string, string> = {
  '<': '\\u003C',
  '>': '\\u003E',
  '\b': '\\b',
  '\f': '\\f',
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t',
  '\0': '\\0',
  '\u2028': '\\u2028',
  '\u2029': '\\u2029',
};

// File names become code in generated modules. JSON.stringify leaves `<`, `>`, and
// line separators unescaped, which can end a script or a string in older parsers.
function toStringLiteral(value: string): string {
  return JSON.stringify(value).replace(
    /[<>\b\f\n\r\t\0\u2028\u2029]/g,
    (character) => UNSAFE_CHARACTERS[character]
  );
}

function hasSchemaEntry(schemaDir: string, name: string): boolean {
  try {
    return fs
      .readdirSync(schemaDir)
      .some((entry) => entry === name || entry.startsWith(`${name}.`));
  } catch {
    return false;
  }
}

// Served with a 404 for URLs without a page, unless the route file has content.
// It doesn't repeat the requested path, which would let a URL write the response.
const DEFAULT_NOT_FOUND = `# Page not found

There's no page at this URL. Start from the [home page](/) to find the pages
that exist.
`;

function markdownRoute(
  resourcePath: string,
  appDir: string,
  extensions: string[],
  notFound: string
): string {
  const pages = Object.entries(findPages(appDir, extensions))
    .map(
      ([url, file]) =>
        `  ${toStringLiteral(url)}: () => import(${toStringLiteral(
          getRelativeImportPath(resourcePath, path.join(appDir, file))
        )}),`
    )
    .join('\n');

  return `const pages = {
${pages}
};

const notFound = ${toStringLiteral(notFound.trim() ? notFound : DEFAULT_NOT_FOUND)};

export const dynamicParams = true;

export function generateStaticParams() {
  return Object.keys(pages).map((url) => ({
    path: url === '/' ? [] : url.slice(1).split('/'),
  }));
}

export async function GET(request, {params}) {
  const {path = []} = await params;
  const url = '/' + path.join('/');
  if (!Object.prototype.hasOwnProperty.call(pages, url)) {
    return new Response(notFound, {
      status: 404,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        Vary: 'Accept',
      },
    });
  }
  const page = await pages[url]();
  return new Response(await page.getMarkdown(), {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      Vary: 'Accept',
      Link: '<' + url + '>; rel="canonical"',
    },
  });
}
`;
}

async function gatherPartials(
  this: LoaderContext,
  ast: Markdoc.Node,
  schemaDir: string,
  tokenizer: Markdoc.Tokenizer,
  parseOptions: Markdoc.ParserArgs
): Promise<Record<string, string>> {
  let partials: Record<string, string> = {};

  for (const node of ast.walk()) {
    const file = node.attributes.file;

    if (
      node.type === 'tag' &&
      node.tag === 'partial' &&
      typeof file === 'string' &&
      !partials[file]
    ) {
      const filepath = path.join(schemaDir, file);
      // parsing is not done here because then we have to serialize and reload from JSON at runtime
      const content = await fs.promises.readFile(filepath, {
        encoding: 'utf8',
      });

      if (content) {
        const tokens = tokenizer.tokenize(content);
        const ast = Markdoc.parse(tokens, parseOptions);
        partials = {
          ...partials,
          [file]: content,
          ...(await gatherPartials.call(
            this,
            ast,
            schemaDir,
            tokenizer,
            parseOptions
          )),
        };
      }
    }
  }

  return partials;
}

// Returning a JSX object is what allows fast refresh to work
async function load(this: LoaderContext, source: string): Promise<string> {
  // https://webpack.js.org/concepts/module-resolution/
  const resolve = this.getResolve({
    // https://webpack.js.org/api/loaders/#thisgetresolve
    extensions: ['.js', '.jsx', '.json', '.ts', '.tsx', '...'],
    preferRelative: true,
  });

  const {
    dir, // Root directory from Next.js (contains next.config.js)
    mode = 'static',
    schemaPath = DEFAULT_SCHEMA_PATH,
    options: { slots = false, ...options } = {
      allowComments: true,
    },
    nextjsExports = ['metadata', 'revalidate'],
    appDir = false,
    pagesDir,
    extensions = ['md', 'mdoc'],
  } = this.getOptions() || {};

  const appRelative = relativeResource(appDir, this.resourcePath);
  if (
    appDir &&
    appRelative !== undefined &&
    extensions.some(
      (extension) => appRelative === `${MARKDOWN_ROUTE_DIR}/route.${extension}`
    )
  ) {
    // New pages must appear in the route without restarting the dev server.
    this.addContextDependency(appDir);
    return markdownRoute(this.resourcePath, appDir, extensions, source);
  }

  const tokenizer = new Markdoc.Tokenizer(options);
  const parseOptions = { slots };
  const schemaDir = path.resolve(dir, schemaPath || DEFAULT_SCHEMA_PATH);
  const tokens = tokenizer.tokenize(source);
  const ast = Markdoc.parse(tokens, parseOptions);

  const pagesRelative = relativeResource(pagesDir, this.resourcePath);
  // App Router allows colocated content. Only page/layout files are route modules.
  const isAppRoute =
    appRelative !== undefined &&
    /(^|\/)(page|layout)\.[^/]+$/.test(appRelative);
  const isPagesRoute = pagesRelative !== undefined;
  const isPage = isAppRoute || isPagesRoute;
  const relative = isAppRoute
    ? appRelative
    : isPagesRoute
      ? pagesRelative
      : undefined;
  const filepath = relative === undefined ? undefined : `/${relative}`;

  const partials = await gatherPartials.call(
    this,
    ast,
    path.resolve(schemaDir, 'partials'),
    tokenizer,
    parseOptions
  );

  // IDEA: consider making this an option per-page
  const dataFetchingFunction =
    mode === 'server' ? 'getServerSideProps' : 'getStaticProps';

  let schemaCode = 'const schema = {};';
  // Only App Router pages are served as Markdown.
  const markdownCode = isAppRoute
    ? `
const markdownSchema = getMarkdownSchema(schema, markdownHandlers);

export async function getMarkdown() {
  const markdoc = await getMarkdocData({}, markdownSchema);
  return renderers.md(markdoc.content, {handlers: markdownHandlers});
}
`
    : '';
  try {
    const directoryExists = await fs.promises.stat(schemaDir);

    // This creates import strings that cause the config to be imported runtime
    const importAtRuntime = async (variable: string): Promise<string> => {
      const requests = [variable];

      // Turbopack module resolution currently requires explicit relative paths
      // when `preferRelative` is used with bare specifiers (e.g. `tags`).
      if (
        typeof variable === 'string' &&
        !variable.startsWith('.') &&
        !variable.startsWith('/')
      ) {
        requests.push(`./${variable}`);
      }

      let lastError;

      for (const request of requests) {
        try {
          const module = await resolve(schemaDir, request);
          if (module === false)
            throw new Error(`Unable to resolve '${request}'`);
          const modulePath = getRelativeImportPath(this.resourcePath, module);
          return `import * as ${variable} from '${modulePath}'`;
        } catch (error) {
          lastError = error;
        }
      }

      console.debug('[Markdoc loader] Failed to resolve', {
        schemaDir,
        variable,
        error: lastError,
      });
      return `const ${variable} = {};`;
    };

    if (directoryExists) {
      schemaCode = `
        ${await importAtRuntime('config')}
        ${await importAtRuntime('tags')}
        ${await importAtRuntime('nodes')}
        ${await importAtRuntime('functions')}
        ${
          hasSchemaEntry(schemaDir, 'markdown')
            ? `${await importAtRuntime('markdown')}
        markdownHandlers = defaultObject(markdown);`
            : ''
        }
        const schema = {
          tags: defaultObject(tags),
          nodes: defaultObject(nodes),
          functions: defaultObject(functions),
          ...defaultObject(config),
        };`
        .trim()
        .replace(/^\s+/gm, '');
    }
  } catch (error) {
    // Only throw module not found errors if user is passing a custom schemaPath
    if (schemaPath && schemaPath !== DEFAULT_SCHEMA_PATH) {
      throw new Error(`Cannot find module '${schemaPath}' at '${schemaDir}'`);
    }
  }

  this.addContextDependency(schemaDir);

  const frontmatter = ast.attributes.frontmatter
    ? yaml.load(ast.attributes.frontmatter)
    : {};
  const nextjs =
    isRecord(frontmatter) && isRecord(frontmatter.nextjs)
      ? { ...frontmatter.nextjs }
      : {};
  if (isRecord(frontmatter)) {
    const metadata = Object.fromEntries(
      ['title', 'description']
        .filter((name) => Object.prototype.hasOwnProperty.call(frontmatter, name))
        .map((name) => [name, frontmatter[name]])
    );
    if (Object.keys(metadata).length > 0) {
      if (isRecord(nextjs.metadata)) {
        nextjs.metadata = { ...metadata, ...nextjs.metadata };
      } else if (!Object.prototype.hasOwnProperty.call(nextjs, 'metadata')) {
        nextjs.metadata = metadata;
      }
    }
  }
  // Next.js statically analyzes route exports. Emit literal values, not references
  // to frontmatter parsed at runtime, and omit settings the author hasn't supplied.
  const nextjsExportsCode = nextjsExports
    .filter((name) => Object.prototype.hasOwnProperty.call(nextjs, name))
    .map((name) => `export const ${name} = ${JSON.stringify(nextjs[name])};`)
    .join('\n');

  const result = `import React from 'react';
import yaml from 'js-yaml';
// renderers is imported separately so Markdoc isn't sent to the client
import Markdoc, {renderers} from '@markdoc/markdoc'

import {getSchema, getMarkdownSchema, defaultObject} from '@markdoc/next.js/runtime';
/**
 * Schema is imported like this so end-user's code is compiled using build-in babel/webpack configs.
 * This enables typescript/ESnext support
 */
let markdownHandlers = {};
${schemaCode}

const tokenizer = new Markdoc.Tokenizer(${options ? JSON.stringify(options) : ''});

/**
 * Source will never change at runtime, so parse happens at the file root
 */
const source = ${JSON.stringify(source)};
const filepath = ${JSON.stringify(filepath)};
const tokens = tokenizer.tokenize(source);
const parseOptions = ${JSON.stringify(parseOptions)};
const ast = Markdoc.parse(tokens, parseOptions);

/**
 * Like the AST, frontmatter won't change at runtime, so it is loaded at file root.
 * This unblocks future features, such a per-page dataFetchingFunction.
 */
const frontmatter = ast.attributes.frontmatter
  ? yaml.load(ast.attributes.frontmatter)
  : {};

const {components, ...rest} = getSchema(schema)

${isPage ? 'async ' : ''}function getMarkdocData(context = {}, config = rest) {
  const partials = ${JSON.stringify(partials)};

  // Ensure Node.transformChildren is available
  Object.keys(partials).forEach((key) => {
    const tokens = tokenizer.tokenize(partials[key]);
    partials[key] = Markdoc.parse(tokens, parseOptions);
  });

  const cfg = {
    ...config,
    variables: {
      ...(config ? config.variables : {}),
      // user can't override this namespace
      markdoc: {frontmatter},
      // Allows users to eject from Markdoc rendering and pass in dynamic variables via getServerSideProps
      ...(context.variables || {})
    },
    partials,
    source,
  };

  /**
   * transform must be called in dataFetchingFunction to support server-side rendering while
   * accessing variables on the server
   */
  const content = ${isPage ? 'await ' : ''}Markdoc.transform(ast, cfg);

  // Removes undefined
  return JSON.parse(
    JSON.stringify({
      content,
      frontmatter,
      file: {
        path: filepath,
      },
    })
  );
}

${
  !isPagesRoute
    ? ''
    : `export async function ${dataFetchingFunction}(context) {
  return {
    props: {
      markdoc: await getMarkdocData(context),
    },
  };
}`
}
${isAppRoute ? nextjsExportsCode : 'export const markdoc = {frontmatter};'}${markdownCode}
export default${isAppRoute ? ' async' : ''} function MarkdocComponent(props) {
  const markdoc = ${
    isPage
      ? isAppRoute
        ? 'await getMarkdocData()'
        : 'props.markdoc'
      : 'getMarkdocData()'
  };
  // Only execute HMR code in development
  return renderers.react(markdoc.content, React, {
    components: {
      ...components,
      // Allows users to override default components at runtime, via their _app
      ...props.components,
    },
  });
}
`;
  return result;
}

async function loader(this: LoaderContext, source: string): Promise<void> {
  const callback = this.async();
  try {
    const result = await load.call(this, source);
    callback(null, result);
  } catch (error) {
    console.error(error);
    callback(error as Error);
  }
}

export = loader;
