package markdoc

// Tests of the limits markdoc-go sets where JS would overflow its call
// stack and throw a RangeError, which in Go is a fatal error that can't be
// recovered.

import (
	"context"
	"strings"
	"testing"
)

func TestPartialDepth(t *testing.T) {
	ctx := context.Background()
	// A partial that includes itself ends once its variables say so.
	config := &Config{Partials: map[string]*Node{
		"a.md": Parse(`{% if $n %}x{% partial file="a.md" variables={n: false} /%}{% /if %}`),
	}}
	got := mustJSON(t, mustTransform(t, Parse(`{% partial file="a.md" variables={n: true} /%}`), config))
	want := `{"$$mdtype":"Tag","name":"article","attributes":{},"children":[{"$$mdtype":"Tag","name":"p","attributes":{},"children":["x",{"$$mdtype":"Tag","name":"p","attributes":{},"children":[]}]}]}`
	if got != want {
		t.Errorf("got  %s\nwant %s", got, want)
	}

	// One that never ends is an error.
	config = &Config{Partials: map[string]*Node{"b.md": Parse(`{% partial file="b.md" /%}`)}}
	_, err := Transform(ctx, Parse(`{% partial file="b.md" /%}`), config)
	if err == nil || !strings.Contains(err.Error(), "b.md") {
		t.Errorf("got error %v, want one naming b.md", err)
	}
}
