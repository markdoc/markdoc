package markdoc

// Tests of how Go values in variables and function results behave as the
// JS values they stand for.

import (
	"context"
	"testing"

	"markdoc.dev/markdoc/internal/js"
)

type (
	testFlag   bool
	testStatus string
	testLevel  int
	testUser   struct {
		Name     string     `json:"name"`
		N        float32    `json:"n"`
		S        testStatus `json:"s"`
		Password string     `json:"-"`
		Dash     string     `json:"-,"`
	}
)

func TestNamedPrimitiveVariables(t *testing.T) {
	p := false
	config := &Config{Variables: map[string]any{
		"f": testFlag(false),
		"s": testStatus("active"),
		"n": testLevel(3),
		"p": &p,
		"u": testUser{Name: "a", N: 0.1, S: "x", Password: "secret", Dash: "d"},
	}}
	src := `{% if $f %}shown{% else /%}hidden{% /if %} {% $s %} {% if equals($s, "active") %}eq{% /if %} {% if equals($n, 3) %}three{% /if %} {% $p %} {% debug($u) %}`
	got := mustJSON(t, mustTransform(t, Parse(src), config))
	// What JS gives for the same values as JS primitives, but for the "-"
	// field, which encoding/json names "-".
	want := `{"$$mdtype":"Tag","name":"article","attributes":{},"children":[{"$$mdtype":"Tag","name":"p","attributes":{},"children":["hidden"," ","active"," ","eq"," ","three"," ",false," ","{\n  \"name\": \"a\",\n  \"n\": 0.1,\n  \"s\": \"x\",\n  \"-\": \"d\"\n}"]}]}`
	if got != want {
		t.Errorf("got  %s\nwant %s", got, want)
	}
	if out := mustJSON(t, mustTransform(t, Parse(`{% $u.Password %}`), config)); out != `{"$$mdtype":"Tag","name":"article","attributes":{},"children":[{"$$mdtype":"Tag","name":"p","attributes":{},"children":[null]}]}` {
		t.Errorf("json:\"-\" field was readable: %s", out)
	}
}

type testNode struct {
	Name   string
	Parent *testNode
}

func TestCircularVariable(t *testing.T) {
	n := &testNode{Name: "a"}
	n.Parent = n
	// JSON.stringify throws a TypeError on a circular structure.
	_, err := Transform(context.Background(), Parse(`{% debug($n) %}`), &Config{Variables: map[string]any{"n": n}})
	if err == nil {
		t.Error("got no error")
	}

	// Array.prototype.join gives "" for an array inside itself.
	a := []any{1, nil}
	a[1] = a
	if got := js.ToString(a); got != "1," {
		t.Errorf("String(a) = %q, want %q", got, "1,")
	}
}

type testMeta struct{ M any }

func TestEqualsUncomparable(t *testing.T) {
	m := testMeta{M: map[string]any{"a": 1}}
	got := mustJSON(t, mustTransform(t, Parse(`{% if equals($m, $m) %}yes{% else /%}no{% /if %}`), &Config{Variables: map[string]any{"m": m}}))
	if got != `{"$$mdtype":"Tag","name":"article","attributes":{},"children":[{"$$mdtype":"Tag","name":"p","attributes":{},"children":["no"]}]}` {
		t.Errorf("got %s", got)
	}
}

type testWithFuncs struct {
	A int    `json:"a"`
	F func() `json:"f"`
	G []any  `json:"g"`
}

// JSON.stringify leaves functions out of objects and writes them as null in
// arrays, where Go has no encoding for them.
func TestFuncVariables(t *testing.T) {
	v := testWithFuncs{A: 1, F: func() {}, G: []any{1, func() {}}}
	got := mustJSON(t, mustTransform(t, Parse(`{% debug($p) %}`), &Config{Variables: map[string]any{"p": v}}))
	want := `{"$$mdtype":"Tag","name":"article","attributes":{},"children":["{\n  \"a\": 1,\n  \"g\": [\n    1,\n    null\n  ]\n}"]}`
	if got != want {
		t.Errorf("got  %s\nwant %s", got, want)
	}
}

func TestNilNode(t *testing.T) {
	ctx := context.Background()
	if _, err := Transform(ctx, nil, nil); err == nil {
		t.Error("Transform: no error")
	}
	if _, err := Validate(ctx, nil, nil); err == nil {
		t.Error("Validate: no error")
	}
	if _, err := Resolve(ctx, nil, nil); err == nil {
		t.Error("Resolve: no error")
	}
}

// validateLink trims and lowercases as JS does before checking a URL.
func TestValidateLinkJS(t *testing.T) {
	for url, want := range map[string]bool{
		"\ufeffjavascript:x": false, // JS's trim removes U+FEFF.
		"javascr\u0130pt:x":  true,  // JS lowercases İ to i and U+0307.
		" JavaScript:x":      false,
		"data:image/png;x":   true,
	} {
		if got := validateLink(url); got != want {
			t.Errorf("validateLink(%q) = %v, want %v", url, got, want)
		}
	}
}

// Slots hold nodes, but other values set in them are skipped, not a panic.
func TestNonNodeSlots(t *testing.T) {
	doc := Parse("{% x %}\ny\n{% /x %}")
	doc.Children[0].Slots.Set("s", "not a node")
	doc.Children[0].Slots.Set("n", (*Node)(nil))
	ctx := context.Background()
	if _, err := Transform(ctx, doc, nil); err != nil {
		t.Error(err)
	}
	if _, err := Validate(ctx, doc, nil); err != nil {
		t.Error(err)
	}
	for range doc.Descendants() {
	}
}
