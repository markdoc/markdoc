---
title: Validation
description: Extend Markdoc to provide custom validation for your documents.
---

# {% $markdoc.frontmatter.title %}

## Syntax validation

Markdoc supports syntax validation out of the box using the `validate` function.

```ts
validate(AstNode, ?Config) => ValidateError[]
```

\
Calling `validate` is an optional step that you can use to validate your abstract syntax tree (AST) before rendering. This is useful during testing, continuous integration, or in dev-tools like editor extensions.

{% example %}

```js
const doc = `# Heading`;

const ast = Markdoc.parse(doc);

const errors = Markdoc.validate(ast, config);

// Do something with the errors
```

{% /example %}

If your document contains a syntax error, the output of `validate` looks like this:

{% sideBySide %}

```js
const doc = `{% $invalid_code %}`;

const ast = Markdoc.parse(doc);

const errors = Markdoc.validate(ast, config);
```

```js
// errors
[
  {
    type: 'tag',
    lines: [1, 2],
    location: {
      start: { line: 1 },
      end: { line: 2 }
    },
    error: {
      id: 'missing-closing',
      level: 'critical',
      message: "Node 'callout' is missing closing"
    }
  }
];
```

{% /sideBySide %}

## Schema validation

You can also extend Markdoc with custom validation rules, by adding a `validate` function to [Node](/docs/nodes) or [Tag](/docs/tags) definitions, or to your [custom attribute types](/docs/attributes#create-a-custom-attribute).

### Validating content

Use `Node` or `Tag` `validate` functions to verify the contents are correct, particularly the `children`.

{% example %}

```js
/** @type {import('@markdoc/markdoc').Config} */
const config = {
  tags: {
    provider: {
      render: 'Provider',
      // ...
      validate(node) {
        if (node.children.length !== 1) {
          return [
            {
              id: 'provider-children',
              level: 'critical',
              message: 'Providers must only have one child.'
            }
          ];
        }
        return [];
      }
    }
  }
};
```

{% /example %}

### Validating attributes

Use [custom `Attribute` types](/docs/attributes#create-a-custom-attribute) to validate that the attributes passed to your tags and nodes are correct.

{% example %}

```js
export class ImageSrc {
  validate(value, config) {
    if (!value.startsWith('https://')) {
      return [
        {
          id: 'image-src',
          level: 'error',
          message: 'All image srcs should contain fully qualified URLs.'
        }
      ];
    }
    return [];
  }
}

/** @type {import('@markdoc/markdoc').Config} */
const config = {
  image: {
    render: 'img',
    attributes: {
      src: {
        type: ImageSrc,
        required: true
        // ...
      }
      // ...
    }
  }
};
```

{% /example %}

## From the command line

The `markdoc check` command in the [`@markdoc/cli`](https://github.com/markdoc/markdoc/tree/main/packages/cli) package validates files against your project's schema, so you can check content in continuous integration or from a coding agent. It loads the schema from a `markdoc` directory the way the [Next.js plugin](/docs/examples/nextjs) does, including the components that your tags import.

```shell
pnpm add -D @markdoc/cli
pnpm exec markdoc check app
```

The command prints each error with its file and line, and exits with status 1 when any error is at level `error` or `critical`:

```text
files: 22
errors: 1
warnings: 0
diagnostics[1]{file,line,level,id,message}:
  app/docs/syntax/page.md,192,critical,attribute-value-invalid,"Attribute 'type' must match one of [\"caution\",\"check\",\"note\",\"warning\"]. Got 'nope' instead."
```

Add `--json` for structured output, or `--schema-path` to load the schema from another directory. See the [package README](https://github.com/markdoc/markdoc/tree/main/packages/cli#readme) for how the schema is loaded.

## Next steps

- [Render content as HTML or React](/docs/render)
- [Check out common examples](/docs/examples)
