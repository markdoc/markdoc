package html_test

import (
	"context"
	"os"

	"markdoc.dev/markdoc"
	"markdoc.dev/markdoc/renderers/html"
)

func ExampleRenderer() {
	doc := markdoc.Parse("{% callout %}\nRun `go get`.\n{% /callout %}\n")
	config := &markdoc.Config{Tags: map[string]*markdoc.Schema{"callout": {Render: "Callout"}}}
	ctx := context.Background()
	tree, err := markdoc.Transform(ctx, doc, config)
	if err != nil {
		panic(err)
	}

	r := html.Renderer{Handlers: map[string]html.Handler{
		// Render callouts as an aside with a class
		"Callout": func(tag *markdoc.Tag, rc html.RenderContext) (any, error) {
			children, err := rc.RenderChildren(tag.Children)
			class := markdoc.NewOrderedMap()
			class.Set("class", "callout")
			return markdoc.NewTag("aside", class, []any{children}), err
		},
	}}
	if err := r.Render(ctx, os.Stdout, tree); err != nil {
		panic(err)
	}
	// Output:
	// <article><aside class="callout"><p>Run <code>go get</code>.</p></aside></article>
}

type userKey struct{}

// Values a render needs, such as the signed-in user, are passed in its
// context.Context, which handlers read with RenderContext.Context.
func ExampleRenderContext_Context() {
	doc := markdoc.Parse("{% greeting /%}\n")
	config := &markdoc.Config{Tags: map[string]*markdoc.Schema{"greeting": {Render: "Greeting"}}}
	ctx := context.Background()
	tree, err := markdoc.Transform(ctx, doc, config)
	if err != nil {
		panic(err)
	}

	r := html.Renderer{Handlers: map[string]html.Handler{
		"Greeting": func(_ *markdoc.Tag, rc html.RenderContext) (any, error) {
			name, _ := rc.Context().Value(userKey{}).(string)
			return markdoc.NewTag("p", nil, []any{"Hello, " + name + "!"}), nil
		},
	}}
	if err := r.Render(context.WithValue(ctx, userKey{}, "Ada"), os.Stdout, tree); err != nil {
		panic(err)
	}
	// Output: <article><p>Hello, Ada!</p></article>
}
