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

func TestValueDepth(t *testing.T) {
	nest := map[string]func(int) string{
		"function": func(n int) string { return strings.Repeat("f(", n) + strings.Repeat(")", n) },
		"array":    func(n int) string { return strings.Repeat("[", n) + strings.Repeat("]", n) },
		"hash":     func(n int) string { return strings.Repeat("{a: ", n) + "1" + strings.Repeat("}", n) },
	}
	for name, value := range nest {
		// compat/values-deep.md checks values at the limit against JS.
		// Deeper ones, which JS throws a RangeError on, are a syntax error,
		// however deep, and formatting them doesn't overflow the stack.
		for _, n := range []int{maxValueDepth + 1, 500000} {
			doc := Parse("{% a x=" + value(n) + " /%}")
			var errs []string
			for node := range doc.Descendants() {
				for _, e := range node.Errors {
					errs = append(errs, e.ID)
				}
			}
			if len(errs) == 0 {
				t.Errorf("%s nested %d deep: no error", name, n)
			}
			Format(doc, nil)
		}
	}
}

func TestFromJSONDepth(t *testing.T) {
	data := `{"$$mdtype":"Node","errors":[],"lines":[],"inline":false,"attributes":{"x":` +
		strings.Repeat("[", 20000000) + strings.Repeat("]", 20000000) +
		`},"children":[],"type":"document","annotations":[],"slots":{}}`
	if _, err := FromJSON([]byte(data)); err == nil || !strings.Contains(err.Error(), "depth") {
		t.Errorf("got error %v, want one about depth", err)
	}
}
