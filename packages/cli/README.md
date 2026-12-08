# `@markdoc/cli`

Validate [Markdoc](https://markdoc.dev) content against your project's schema from
the command line, in CI, or from a coding agent.

## Setup

Install the CLI as a development dependency of the project that contains your
content. It validates with the project's installed `@markdoc/markdoc` and requires
Node.js 22.12 or later.

```sh
pnpm add -D @markdoc/cli
```

Add a script that checks your content, and run it in CI:

```json
{
  "scripts": {
    "lint:content": "markdoc check app markdoc/partials"
  }
}
```

## `markdoc check`

```sh
markdoc check [paths...] [--schema-path <dir>]
```

Validates each file with `Markdoc.validate` and prints one diagnostic per problem,
with its file, line, level, error ID, and message:

```text
files: 3
errors: 1
warnings: 0
diagnostics[1]{file,line,level,id,message}:
  app/docs/page.md,7,error,attribute-value-invalid,"Attribute 'type' must match one of [\"note\",\"warning\"]. Got 'nope' instead."
```

The command exits with status 1 when a diagnostic is at level `error` or
`critical`, when the schema fails to load, or when no files match.

- `paths` are files or directories, relative to the working directory. Directories
  are searched for `.md` and `.mdoc` files, skipping `node_modules` and directories
  whose names start with a dot. Files named explicitly are checked whatever their
  extension. Without paths, the command checks the working directory.
- `--schema-path` is the schema directory, `./markdoc` by default.
- `--json` prints the same report as JSON. `--format` selects `toon`, `json`,
  `yaml`, `md`, or `jsonl`.

### Schema

The CLI loads the schema the way [`@markdoc/next.js`](https://markdoc.dev/docs/examples/nextjs)
does, so the command and your site agree:

- The `config`, `tags`, `nodes`, and `functions` modules in the schema directory,
  with any of the extensions `.js`, `.jsx`, `.json`, `.ts`, or `.tsx`, or as an
  `index` file in a directory of that name. Missing modules are empty, and a
  default export is used when present. The schema is
  `{ tags, nodes, functions, ...config }`.
- Each `.md` and `.mdoc` file in the schema's `partials` directory, keyed by its
  path in that directory. Partials that `config` defines take precedence.
- Comments are enabled in the tokenizer.
- When the config defines `variables`, each document's frontmatter is available
  as `$markdoc.frontmatter`, as it is when the plugin renders the page.

Without a `./markdoc` directory, the CLI validates against Markdoc's built-in tags
and nodes. A schema directory passed with `--schema-path` must exist.

Validation does not descend into the files that `partial` tags include. To check
partials, pass their directory as a path.

The CLI doesn't read `next.config.js`, so it does not apply tokenizer or `slots`
options passed to `withMarkdoc`.

### Components

Schemas usually import the components that render their tags. The CLI bundles the
schema modules with [esbuild](https://esbuild.github.io), writes the bundle to
`node_modules/.cache/markdoc` in the package that contains the schema, and loads
it in Node.js. Packages such as `react` and `next` load from the project's
dependencies. Stylesheets, images, and fonts are empty modules. Components are
loaded but not rendered, so values that tags import from them, such as a list of
allowed attribute values, are the same as on your site.

Code that runs when a module loads and requires a browser or a framework compiler
fails in Node.js. The command then reports a `SCHEMA_LOAD_FAILED` error that names
the schema module and the location of the error:

```text
Error (SCHEMA_LOAD_FAILED): Failed to load markdoc/tags.ts (error at components/Theme.tsx:2:14)

Details: window is not defined
```

Move that code into the component, or behind a check for the environment.

## `markdoc schema`

```sh
markdoc schema [--schema-path <dir>]
```

Prints the tags, nodes, and functions that content can use, as validation sees
them: Markdoc's built-ins merged with the project's schema, each marked with its
`source`. Each tag and node lists the element or component it renders, its
allowed children, whether it must be inline or self-closing, its slots, and its
attributes with their type, default, allowed values, and error level. The report
also lists the global attributes, the top-level variable names, and the partials.

```text
tags:
  callout:
    source: project
    render: Callout
    children[3]: paragraph,tag,list
    attributes:
      type:
        type: String
        default: note
        matches[4]: caution,check,note,warning
        errorLevel: critical
```

Allowed values that a schema computes from the config, or imports from a
component, are printed as they resolve. Use `--json` for structured output.

## Agents

The CLI is built on [incur](https://github.com/wevm/incur), which provides agent
integrations for its commands:

- `markdoc --llms` and `markdoc --llms-full` print a manifest of the commands and
  their arguments.
- `markdoc --mcp` starts a Model Context Protocol server over stdio with
  read-only `check` and `schema` tools.
- `markdoc mcp add` registers that server with your agents, and `markdoc skills add`
  installs a skill that describes the CLI. Both install globally by default. For a
  project dependency, register the project's own CLI:

  ```sh
  pnpm exec markdoc mcp add --no-global --command "pnpm exec markdoc --mcp"
  pnpm exec markdoc skills add --no-global
  ```

The [Markdoc agent skills](https://github.com/markdoc/markdoc/tree/main/plugins/markdoc)
use `markdoc check` to verify the content they write.

## Contributing

This package is maintained in [`packages/cli` in the Markdoc repository](https://github.com/markdoc/markdoc/tree/main/packages/cli).
Contributions and feedback are welcome. See the [contributing guide](https://github.com/markdoc/markdoc/blob/main/.github/CONTRIBUTING.md).

From the repository root, using the Node version in `.node-version`:

1. Run `pnpm install`
1. Run `pnpm exec turbo run test type:check lint --filter=@markdoc/cli`

Turborepo builds the local `@markdoc/markdoc` dependency and this package before
running the tests, which run the built `bin/markdoc.js`. Edit the TypeScript files
in `src`; the build writes ES modules to the ignored `dist` directory.

Use `pnpm changeset` at the repository root to add release notes for `@markdoc/cli`.

## Code of conduct

This project has adopted the Stripe [Code of conduct](https://github.com/markdoc/markdoc/blob/main/.github/CODE_OF_CONDUCT.md).

## License

This project uses the [MIT license](LICENSE).
