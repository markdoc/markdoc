package md_test

import (
	"context"
	"os"

	"markdoc.dev/markdoc"
	"markdoc.dev/markdoc/renderers/md"
)

func ExampleRenderer() {
	doc := markdoc.Parse("# Install\n\n{% callout %}\nRun `go get`.\n{% /callout %}\n")
	config := &markdoc.Config{Tags: map[string]*markdoc.Schema{"callout": {Render: "Callout"}}}
	ctx := context.Background()
	tree, err := markdoc.Transform(ctx, doc, config)
	if err != nil {
		panic(err)
	}

	r := md.Renderer{Handlers: map[string]md.Handler{
		// Render callouts as blockquotes
		"Callout": func(tag *markdoc.Tag, rc md.RenderContext) ([]*markdoc.Node, error) {
			children, err := rc.RenderChildren(tag.Children)
			return []*markdoc.Node{markdoc.NewNode("blockquote", nil, children, "")}, err
		},
	}}
	if err := r.Render(ctx, os.Stdout, tree); err != nil {
		panic(err)
	}
	// Output:
	// # Install
	//
	// > Run `go get`.
}
