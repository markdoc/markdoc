# Markdoc for Go

A Go implementation of [Markdoc](https://markdoc.dev). It parses, validates,
transforms and formats documents with the same results as
[`@markdoc/markdoc`](../markdoc), byte for byte, and supports multiple
[renderers](#renderers). [Differences from JS](#differences-from-js) lists
what it doesn't support.

```shell
go get markdoc.dev/markdoc
```

## Usage

Parse a document, validate it against your schemas, and transform it into a
renderable tree:

```go
import "markdoc.dev/markdoc"

source := `# Getting started

{% callout type="tip" %}
Install with **go get**.
{% /callout %}
`

config := &markdoc.Config{
	Tags: map[string]*markdoc.Schema{
		"callout": {
			Render: "Callout",
			Attributes: []markdoc.SchemaAttribute{
				{Name: "type", Type: markdoc.TypeString, Default: "note"},
			},
		},
	},
}

ctx := context.Background()
doc := markdoc.Parse(source)
errs, err := markdoc.Validate(ctx, doc, config)
for _, e := range errs {
	fmt.Println(e.Error.Message)
}
tree, err := markdoc.Transform(ctx, doc, config)
```

Validate and Transform pass `ctx` to every hook in the config, such as a
schema's `Transform` or a function's, and stop with `ctx.Err()` once it is
done.

Markdoc's built-in nodes become tags such as `h1`, `p` and `strong`. Custom
tags become the name their schema renders, here `Callout`, which a renderer's
handlers turn into output.

## Renderers

Each renderer is a `Renderer` value. Its zero value renders the built-in
nodes, and `Handlers`, keyed by rendered tag name, render everything else.
A handler gets a `RenderContext`, here `rc`, and calls `rc.RenderChildren` to
render the tag's children; `Children` and `None` render a tag as its children
or as nothing.

`Render` takes a `context.Context` first, like Transform, and stops with
`ctx.Err()` once it is done. Handlers read it with `rc.Context()`, so values a
render needs, such as the current page, travel in it with a typed accessor:

```go
type pageKey struct{}

func pageFrom(ctx context.Context) *Page {
	p, _ := ctx.Value(pageKey{}).(*Page)
	return p
}

err := r.Render(context.WithValue(ctx, pageKey{}, page), os.Stdout, tree)
```

### HTML

```go
import "markdoc.dev/markdoc/renderers/html"

r := html.Renderer{Handlers: map[string]html.Handler{
	"Callout": func(tag *markdoc.Tag, rc html.RenderContext) (any, error) {
		children, err := rc.RenderChildren(tag.Children)
		attrs := markdoc.NewOrderedMap()
		attrs.Set("class", "callout "+tag.Attributes.Get("type").(string))
		return markdoc.NewTag("aside", attrs, []any{children}), err
	},
}}
err := r.Render(ctx, os.Stdout, tree)
```

```html
<article><h1>Getting started</h1><aside class="callout tip"><p>Install with <strong>go get</strong>.</p></aside></article>
```

HTML handlers return a tree of tags and text, which is escaped like the rest
of the output.

### Markdown

```go
import "markdoc.dev/markdoc/renderers/md"

r := md.Renderer{Handlers: map[string]md.Handler{
	"Callout": func(tag *markdoc.Tag, rc md.RenderContext) ([]*markdoc.Node, error) {
		children, err := rc.RenderChildren(tag.Children)
		return []*markdoc.Node{markdoc.NewNode("blockquote", nil, children, "")}, err
	},
}}
err := r.Render(ctx, os.Stdout, tree)
```

```markdown
# Getting started

> Install with **go get**.
```

Markdown handlers return Markdown nodes, such as `paragraph`, `list` and
`text`, and the output is CommonMark with GFM tables. Text is escaped so it
keeps its meaning, and content Markdown can't express, such as a Markdoc tag,
is an error.

`OnError` renders the rest of the document when a handler fails. It is called
with the error and the tag whose handler returned an error or nodes Markdown
can't express, and returns the nodes to render in the tag's place, or none to
leave it out:

```go
r.OnError = func(err error, tag *markdoc.Tag, rc md.RenderContext) ([]*markdoc.Node, error) {
	log.Printf("rendering %s: %v", tag.Name, err)
	return rc.RenderChildren(tag.Children)
}
```

An error `OnError` returns stops rendering.

## Differences from JS

The results match `@markdoc/markdoc` for everything this package supports.
It doesn't support:

- **Tokenizer options.** Documents are parsed with markdown-it's default
  options, as `Markdoc.parse` uses them. The `typographer`, `linkify`,
  `breaks`, `html`, `allowIndentation` and `allowComments` options and link
  validation options aren't available, and Parse takes source, not tokens.
- **Promises.** Hooks and handlers are synchronous. They take a
  `context.Context` for cancellation and deadlines instead.
- **Render data.** The JS Markdown renderer's `data` option has no
  equivalent: values travel in the `context.Context` passed to `Render`.
- **React.** There are HTML and Markdown renderers, but no React renderers,
  and a schema's `Render` is a tag name, not a component.
- **JS regular expressions.** `MatchRegexp` takes a Go `*regexp.Regexp`, so
  patterns that need lookaround or backreferences have no equivalent.
- **Lists of nodes.** Resolve, Transform and Validate take one node, and each
  partial is one document.
- **Call stack limits.** Where JS would overflow its call stack and throw a
  `RangeError`, which in Go is a fatal error, markdoc-go reports an error
  instead: partials can include partials 128 deep, a tag's values can nest
  1000 deep, and FromJSON's input 10000 deep.

## Development

The tests compare every result with `@markdoc/markdoc`, using fixtures
generated from its workspace build:

```shell
pnpm --filter @markdoc/markdoc build
pnpm --filter @markdoc/markdoc-go test
```
