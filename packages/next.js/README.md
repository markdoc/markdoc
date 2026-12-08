# `@markdoc/next.js`

Using the `@markdoc/next.js` plugin allows you to create custom `.md` and `.mdoc` pages in your Next.js apps, and automatically render them with [`markdoc`](https://github.com/markdoc/markdoc).

## Setup

The first thing you'll need to do is install `@markdoc/next.js` and add it to your project's config.

1. From your project, run this command to install `@markdoc/next.js`:
   ```sh
   pnpm add @markdoc/next.js @markdoc/markdoc
   ```
2. Open `next.config.js` and add the following code:

   When using Webpack:

   ```js
   // next.config.js

   const withMarkdoc = require('@markdoc/next.js');

   module.exports = withMarkdoc(/* options */)({
     pageExtensions: ['js', 'jsx', 'ts', 'tsx', 'md', 'mdoc'],
   });
   ```

   For [Turbopack support](https://nextjs.org/docs/app/api-reference/turbopack), add the following configuration:

   ```js
   // next.config.js
   module.exports = withMarkdoc({
     schemaPath: './markdoc', // Wherever your Markdoc schema lives
   })({
     pageExtensions: ['js', 'jsx', 'ts', 'tsx', 'md', 'mdoc'],
     turbopack: {}, // Turbopack only runs the loader when a base config exists
   });
   ```

   Turbopack currently requires every schema entry file referenced by `schemaPath` to exist,
   even if you are not customizing them yet. Create `config.js`, `nodes.js`, `tags.js`, and
   `functions.js` in that directory (exporting empty objects is fine) so the loader can resolve
   them during the build.

   The plugin discovers `app/` and `pages/` (or their `src/` equivalents) from
   the project directory. This defaults to the working directory for Turbopack;
   set `dir` if your Next.js project lives elsewhere.

3. Create `app/docs/getting-started/page.md`, using your existing `app/layout.js`.

   ```
   app
   ├── layout.js
   ├── page.md
   └── docs
       └── getting-started
           └── page.md
   ```

4. Add content and metadata to `page.md`:

   ```md
   ---
   title: Get started with Markdoc
   description: How to get started with Markdoc
   ---

   # Get started with Markdoc
   ```

See [our docs](https://markdoc.dev/docs/examples/nextjs) for more options.

## App Router

`page.md` files compile as async Server Components. They participate in
Next.js routing and layouts directly; no JavaScript wrapper is needed. Colocated
Markdown with other filenames remains an importable synchronous component.

The loader turns top-level `title` and `description` frontmatter into a static
Next.js `metadata` export. Other frontmatter fields remain document data. Put
shared metadata defaults and title templates in your usual `layout.js`.

Use `nextjs.metadata` for additional metadata or to override the inferred fields.
Its fields take precedence, including explicit `null` or empty values; an empty
object keeps the inferred defaults. For example, this keeps the document title
and uses a different browser title:

```yaml
title: Getting started
description: Set up your first Markdoc page
nextjs:
  metadata:
    title: Get started with Markdoc
    alternates:
      canonical: /docs/getting-started
  revalidate: 3600
```

The loader also emits `nextjs.revalidate` as a literal route export so Next.js
can statically analyze it. Other static route exports can be enabled with
`nextjsExports`, for example:

```js
withMarkdoc({ nextjsExports: ['metadata', 'revalidate', 'dynamic', 'runtime'] })
```

Excluding `metadata` from `nextjsExports` disables its export, including inferred
metadata. Pages without metadata fields omit the export and inherit layout defaults.

Frontmatter remains available inside the document through `$markdoc.frontmatter`.
Native App Router page/layout modules export only their component, configured
Next.js exports, and `getMarkdown` (see [Serving Markdown](#serving-markdown)).
Ordinary imported Markdown continues to export `markdoc.frontmatter`.

For the Pages Router, use `pages/docs/getting-started.md`. Existing `getStaticProps`
and `getServerSideProps` behavior is unchanged, including projects with both routers.

## Serving Markdown

App Router pages can also be served as Markdown, for example to LLMs and coding
agents. Add a route file, which can be empty:

```
app
└── markdoc
    └── [[...path]]
        └── route.md
```

The plugin compiles this file into a route handler for every `page.md`. Once the
file exists, restart the dev server and each page is also available:

- at its `.md` URL, such as `/docs/getting-started.md` (`/.md` or `/index.md` for `/`).
- at its usual URL when the `Accept` header prefers Markdown: `text/markdown` is
  listed before any `text/html`, or `text/plain` is listed first. Browsers keep
  getting HTML.

A URL without a page returns a 404 with a short Markdown page that links to the
home page. To write your own, such as one that links to your `llms.txt`, put
Markdown in `route.md`; the plugin serves its content, as written, for those URLs.

Markdown is prerendered at build time with
[`Markdoc.renderers.md`](https://markdoc.dev/docs/render#markdown), and pages added
during development are served without a restart. Responses use
`Content-Type: text/markdown`, a `Link` header pointing to the page's canonical URL,
and `Vary: Accept`. Next.js replaces `Vary` on prerendered HTML pages, so a shared
cache can serve HTML to a client that negotiates with `Accept`; `.md` URLs always
return Markdown.

Nodes you render with your own components, such as `heading` or `fence`, use
Markdoc's standard nodes in Markdown, so headings, code blocks, and links stay
standard Markdown. Other components render their children. To convert a component
differently, default-export handlers from `markdown.js` in your schema directory,
keyed like your components (the PascalCase name of the tag or node):

```js
// markdoc/markdown.js
import { Ast } from '@markdoc/markdoc';

export default {
  Callout: (tag, { renderChildren }) =>
    new Ast.Node('blockquote', {}, renderChildren(tag.children)),
  Tabs: 'children',
  Playground: 'none',
};
```

A handler registered for a node's component replaces the standard node. Pages
Router pages and pages with dynamic segments are not served as Markdown.

## Contributing

This package is maintained in [`packages/next.js` in the Markdoc repository](https://github.com/markdoc/markdoc/tree/main/packages/next.js).
Contributions and feedback are welcome. See the [contributing guide](https://github.com/markdoc/markdoc/blob/main/.github/CONTRIBUTING.md).

From the repository root, using the Node version in `.node-version`:

1. Run `pnpm install`
1. Run `pnpm exec turbo run test test:types type:check --filter=@markdoc/next.js`

Turborepo builds the local `@markdoc/markdoc` dependency and this package before
running the tests. Edit the TypeScript files in `src`; the build generates
CommonJS JavaScript and declarations in the ignored `dist` directory, which is
published to npm. The package tests cover the compiled loader and packed-package
imports and types with Next.js 14 and the installed Next.js version.

Use `pnpm changeset` at the repository root to add release notes for `@markdoc/next.js`.

## Code of conduct

This project has adopted the Stripe [Code of conduct](https://github.com/markdoc/markdoc/blob/main/.github/CODE_OF_CONDUCT.md).

## License

This project uses the [MIT license](LICENSE).
