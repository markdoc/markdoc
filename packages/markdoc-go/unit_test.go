package markdoc

// Ports of the JS unit tests that build nodes and tags by hand, which the
// fixtures can't express. Each test names the JS test file it mirrors.

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"
)

// attrs builds an *OrderedMap from alternating keys and values.
func attrs(kv ...any) *OrderedMap {
	m := NewOrderedMap()
	for i := 0; i < len(kv); i += 2 {
		m.Set(kv[i].(string), kv[i+1])
	}
	return m
}

func textNode(content any) *Node { return NewNode("text", attrs("content", content), nil, "") }

func inlineText(content string) *Node {
	return NewNode("inline", nil, []*Node{textNode(content)}, "")
}

func mustJSON(t *testing.T, v any) string {
	t.Helper()
	b, err := marshalJS(v)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func assertJSON(t *testing.T, got, want any) {
	t.Helper()
	if g, w := mustJSON(t, got), mustJSON(t, want); g != w {
		t.Errorf("got  %s\nwant %s", g, w)
	}
}

func mustTransform(t *testing.T, n *Node, c *Config) any {
	t.Helper()
	out, err := Transform(context.Background(), n, c)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func TestIsTag(t *testing.T) {
	for _, v := range []any{nil, "x", 1.0, attrs("name", "div"), []any{}, (*Tag)(nil)} {
		if IsTag(v) {
			t.Errorf("IsTag(%#v) = true", v)
		}
	}
	if !IsTag(NewTag("", nil, nil)) {
		t.Error("IsTag(NewTag()) = false")
	}
	if got := NewTag("", nil, nil); got.Name != "div" || got.Attributes == nil || got.Children == nil {
		t.Errorf("NewTag defaults: %#v", got)
	}
}

// ast/node.test.ts

func TestTransformBuiltInNodes(t *testing.T) {
	heading := func(level any) *Node {
		return NewNode("heading", attrs("level", level), []*Node{inlineText("This is a heading")}, "")
	}

	assertJSON(t, mustTransform(t, heading(1.0), nil), NewTag("h1", nil, []any{"This is a heading"}))

	for _, level := range []any{"1>x", "2", 0.0, 7.0, 1.5} {
		assertJSON(t, mustTransform(t, heading(level), nil), []any{"This is a heading"})
	}

	fence := NewNode("fence", attrs("language", "ruby", "content", "test"), nil, "")
	assertJSON(t, mustTransform(t, fence, nil), NewTag("pre", attrs("data-language", "ruby"), []any{"test"}))

	custom := *Nodes["fence"]
	custom.Render = "Code"
	fence = NewNode("fence", attrs("language", "ruby", "content", "test", "process", false), nil, "")
	assertJSON(t,
		mustTransform(t, fence, &Config{Nodes: map[string]*Schema{"fence": &custom}}),
		NewTag("Code", attrs("data-language", "ruby"), []any{"test"}))

	code := *Nodes["code"]
	code.Render = "InlineCode"
	assertJSON(t,
		mustTransform(t, NewNode("code", attrs("content", "test"), nil, ""), &Config{Nodes: map[string]*Schema{"code": &code}}),
		NewTag("InlineCode", nil, []any{"test"}))
}

func TestTransformFunctions(t *testing.T) {
	foo := &Schema{Transform: func(context.Context, *Node, *Config) (any, error) { return NewTag("foo", nil, nil), nil }}
	assertJSON(t,
		mustTransform(t, NewNode("foo", nil, nil, ""), &Config{Nodes: map[string]*Schema{"foo": foo}}),
		NewTag("foo", nil, nil))

	foo = &Schema{
		Attributes: []SchemaAttribute{
			{Name: "bar", Type: TypeString},
			{Name: "test", Type: TypeNumber, Render: "example"},
		},
		Transform: func(ctx context.Context, n *Node, c *Config) (any, error) {
			a, err := n.TransformAttributes(ctx, c)
			return attrs("name", "foo", "attributes", a), err
		},
	}
	assertJSON(t,
		mustTransform(t, NewNode("foo", attrs("bar", "baz", "test", 100.0), nil, ""), &Config{Nodes: map[string]*Schema{"foo": foo}}),
		attrs("name", "foo", "attributes", attrs("bar", "baz", "example", 100.0)))

	failing := &Schema{Transform: func(context.Context, *Node, *Config) (any, error) { return nil, errors.New("boom") }}
	doc := NewNode("document", nil, []*Node{NewNode("foo", nil, nil, "")}, "")
	if _, err := Transform(context.Background(), doc, &Config{Nodes: map[string]*Schema{"foo": failing}}); err == nil || err.Error() != "boom" {
		t.Errorf("a failing transform: got error %v", err)
	}
}

func TestTransformTags(t *testing.T) {
	tags := map[string]*Schema{
		"foo": {Render: "foo", Attributes: []SchemaAttribute{{Name: "bar", Type: TypeString}}},
	}
	example := NewNode("tag", attrs("bar", "baz"), []*Node{inlineText("test")}, "foo")
	assertJSON(t, mustTransform(t, example, &Config{Tags: tags}), NewTag("foo", attrs("bar", "baz"), []any{"test"}))

	example = NewNode("container", attrs("bar", "baz"), []*Node{inlineText("test")}, "")
	assertJSON(t, mustTransform(t, example, &Config{Tags: tags}), []any{"test"})

	nodes := map[string]*Schema{"foo": {}, "bar": {Render: "bar"}}
	example = NewNode("foo", nil, []*Node{NewNode("bar", nil, nil, "")}, "")
	assertJSON(t, mustTransform(t, example, &Config{Nodes: nodes}), []any{NewTag("bar", nil, nil)})
}

func TestTransformAttributes(t *testing.T) {
	assertJSON(t,
		mustTransform(t, NewNode("paragraph", attrs("id", "bar"), nil, ""), nil),
		NewTag("p", attrs("id", "bar"), nil))
	assertJSON(t,
		mustTransform(t, NewNode("paragraph", attrs("class", attrs("foo", true, "bar", false)), nil, ""), nil),
		NewTag("p", attrs("class", "foo"), nil))

	foo := func(attributes ...SchemaAttribute) *Config {
		return &Config{Nodes: map[string]*Schema{"foo": {Render: "foo", Attributes: attributes}}}
	}
	example := NewNode("foo", attrs("bar", 1.0, "baz", "test"), nil, "")
	assertJSON(t,
		mustTransform(t, example, foo(SchemaAttribute{Name: "bar", Type: TypeNumber}, SchemaAttribute{Name: "baz", Type: TypeString})),
		NewTag("foo", attrs("bar", 1.0, "baz", "test"), nil))
	assertJSON(t,
		mustTransform(t, example, foo(SchemaAttribute{Name: "bar", Render: "data-bar"}, SchemaAttribute{Name: "baz", Render: "data-baz"})),
		NewTag("foo", attrs("data-bar", 1.0, "data-baz", "test"), nil))
	assertJSON(t,
		mustTransform(t, example, foo(SchemaAttribute{Name: "bar", Type: TypeNumber})),
		NewTag("foo", attrs("bar", 1.0), nil))

	withDefault := foo(SchemaAttribute{Name: "bar", Type: TypeNumber, Default: 10.0})
	assertJSON(t, mustTransform(t, NewNode("foo", nil, nil, ""), withDefault), NewTag("foo", attrs("bar", 10.0), nil))
	assertJSON(t, mustTransform(t, NewNode("foo", attrs("bar", 1.0), nil, ""), withDefault), NewTag("foo", attrs("bar", 1.0), nil))

	nested := NewNode("foo", attrs("bar", &Variable{Path: []any{"a", "b", "c"}}), nil, "")
	config := foo(SchemaAttribute{Name: "bar", Type: TypeString})
	config.Variables = map[string]any{"a": map[string]any{"b": map[string]any{"c": "example"}}}
	assertJSON(t, mustTransform(t, nested, config), NewTag("foo", attrs("bar", "example"), nil))

	// custom types
	tag := func(typ AttributeType) *Config {
		return &Config{Nodes: map[string]*Schema{"tag": {Render: "tag", Attributes: []SchemaAttribute{{Name: "bar", Type: typ}}}}}
	}
	assertJSON(t,
		mustTransform(t, NewNode("tag", nil, nil, ""), tag(nonNullStringType{})),
		NewTag("tag", attrs("bar", ""), nil))
	assertJSON(t,
		mustTransform(t, NewNode("tag", attrs("bar", "test"), nil, ""), tag(upperCaseStringType{})),
		NewTag("tag", attrs("bar", "TEST"), nil))
}

func TestResolveCopies(t *testing.T) {
	values := []any{&Variable{Path: []any{"value"}}}
	node := NewNode("tag", attrs("nested", attrs("values", values)), []*Node{textNode(&Variable{Path: []any{"value"}})}, "")
	node.Slots.Set("title", textNode(&Function{Name: "identity", Parameters: attrs("0", &Variable{Path: []any{"value"}})}))
	config := &Config{
		Variables: map[string]any{"value": "resolved"},
		Functions: map[string]*ConfigFunction{"identity": {
			Transform: func(_ context.Context, p *OrderedMap, _ *Config) (any, error) { return p.Get("0"), nil },
		}},
	}
	resolved, err := node.Resolve(context.Background(), config)
	if err != nil {
		t.Fatal(err)
	}
	assertJSON(t, resolved.Attributes.Get("nested"), attrs("values", []any{"resolved"}))
	if got := resolved.Children[0].Attributes.Get("content"); got != "resolved" {
		t.Errorf("child content: %v", got)
	}
	if got := resolved.Slots.Get("title").(*Node).Attributes.Get("content"); got != "resolved" {
		t.Errorf("slot content: %v", got)
	}
	if resolved == node || resolved.Children[0] == node.Children[0] || resolved.Attributes == node.Attributes ||
		resolved.Slots == node.Slots || resolved.Slots.Get("title") == node.Slots.Get("title") {
		t.Error("Resolve shares values with the original")
	}
	if _, ok := node.Children[0].Attributes.Get("content").(*Variable); !ok {
		t.Error("Resolve changed the original")
	}
}

// ast/variable.test.ts

func TestVariableResolve(t *testing.T) {
	config := &Config{Variables: map[string]any{
		"foo": map[string]any{"bar": "example", "baz": []any{1.0, map[string]any{"qux": "value"}, 2.0}},
	}}
	resolve := func(v *Variable, c *Config) any {
		out, err := v.Resolve(context.Background(), c)
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	if got := resolve(&Variable{Path: []any{"foo", "bar"}}, config); got != "example" {
		t.Errorf("basic resolution: %v", got)
	}
	if got := resolve(&Variable{Path: []any{"foo", "baz", 1.0, "qux"}}, config); got != "value" {
		t.Errorf("resolution with a number in the path: %v", got)
	}
	if got := resolve(&Variable{Path: []any{"foo", "missing", "deep"}}, config); got != Undefined {
		t.Errorf("missing path: %v", got)
	}
	var seen []any
	fn := &Config{VariableFunc: func(_ context.Context, path []any) any { seen = path; return "example" }}
	if got := resolve(&Variable{Path: []any{"foo", "bar"}}, fn); got != "example" || mustJSON(t, seen) != `["foo","bar"]` {
		t.Errorf("resolution with a function: %v, path %v", got, seen)
	}

	type page struct {
		Title string `json:"title"`
		Tags  []string
	}
	structs := &Config{Variables: map[string]any{"page": &page{Title: "T", Tags: []string{"a", "b"}}}}
	if got := resolve(&Variable{Path: []any{"page", "title"}}, structs); got != "T" {
		t.Errorf("struct field by json name: %v", got)
	}
	if got := resolve(&Variable{Path: []any{"page", "Tags", 1.0}}, structs); got != "b" {
		t.Errorf("struct slice field: %v", got)
	}

	nullConfig := &Config{Variables: map[string]any{"n": nil}}
	if _, err := (&Variable{Path: []any{"n", "prop"}}).Resolve(context.Background(), nullConfig); err == nil ||
		!strings.Contains(err.Error(), "Cannot read properties of null (reading 'prop')") {
		t.Errorf("reading a property of null: %v", err)
	}
}

// functions/index.test.ts

func TestEqualsFunction(t *testing.T) {
	example := &Function{Name: "equals", Parameters: attrs("0", &Variable{Path: []any{"foo"}}, "1", "bar")}
	for value, want := range map[string]bool{"bar": true, "baz": false} {
		got, err := example.Resolve(context.Background(), &Config{Functions: Functions, Variables: map[string]any{"foo": value}})
		if err != nil || got != want {
			t.Errorf("equals with foo=%q: %v, %v", value, got, err)
		}
	}
}

// formatter.test.ts

func TestFormatNodes(t *testing.T) {
	if got := Format(nil, nil); got != "" {
		t.Errorf("empty: %q", got)
	}
	node := NewNode("tag", attrs("undefinedAttribute", Undefined, "validAttribute", true), nil, "tag")
	if got := strings.TrimSpace(Format(node, nil)); got != "{% tag validAttribute=true /%}" {
		t.Errorf("skips over undefined variables: %q", got)
	}
	if got := Format(NewNode("fence", attrs("content", "foo"), nil, ""), nil); got != "```\nfoo\n```\n" {
		t.Errorf("fence without an ending newline: %q", got)
	}
}

// formatter.test.ts: Markdown output formatter

func TestFormatMarkdown(t *testing.T) {
	paragraph := func(children ...*Node) *Node {
		return NewNode("paragraph", nil, []*Node{NewNode("inline", nil, children, "")}, "")
	}
	formatMD := func(v any) string {
		t.Helper()
		s, err := formatMarkdown(v)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}

	node := paragraph(textNode("[a](b) `c` <d> | e"))
	if got := Format(node, nil); got != "[a](b) `c` <d> | e\n" {
		t.Errorf("Format: %q", got)
	}
	if got := formatMD(node); got != "\\[a\\](b) \\`c\\` \\<d> \\| e\n" {
		t.Errorf("escapes literal text that format leaves unescaped: %q", got)
	}

	for content, want := range map[string]string{
		"a":      "`a`\n",
		"a`b":    "``a`b``\n",
		"`a`` b": "``` `a`` b ```\n",
		" a ":    "`  a  `\n",
		"  ":     "`  `\n",
	} {
		if got := formatMD(paragraph(NewNode("code", attrs("content", content), nil, ""))); got != want {
			t.Errorf("code %q: got %q, want %q", content, got, want)
		}
	}

	cell := func(typ, content string) *Node { return NewNode(typ, nil, []*Node{inlineText(content)}, "") }
	row := func(cells ...*Node) *Node { return NewNode("tr", nil, cells, "") }
	table := NewNode("table", nil, []*Node{
		NewNode("thead", nil, []*Node{row(cell("th", "Name"), cell("th", "V"))}, ""),
		NewNode("tbody", nil, []*Node{row(cell("td", "a"), cell("td", "long value"))}, ""),
	}, "")
	if got := Format(table, nil); got != "| Name | V          |\n| ---- | ---------- |\n| a    | long value |\n" {
		t.Errorf("Format table: %q", got)
	}
	if got := formatMD(table); got != "| Name | V |\n| --- | --- |\n| a | long value |\n" {
		t.Errorf("emits compact tables where format pads columns: %q", got)
	}

	item := func(content string) *Node { return NewNode("item", nil, []*Node{inlineText(content)}, "") }
	list := NewNode("list", attrs("ordered", true, "start", 2.0), []*Node{item("a"), item("b")}, "")
	if got := Format(list, nil); got != "2. a\n1. b\n" {
		t.Errorf("Format list: %q", got)
	}
	if got := formatMD(list); got != "2. a\n3. b\n" {
		t.Errorf("increments ordered list markers: %q", got)
	}

	for _, v := range []*Node{
		NewNode("tag", nil, nil, "callout"),
		textNode(&Variable{Path: []any{"x"}}),
		NewNode("comment", attrs("content", "x"), nil, ""),
	} {
		if _, err := formatMarkdown(v); err == nil {
			t.Errorf("rejects Markdoc-only syntax: no error for %s", v.Type)
		}
	}
}

type ctxKey struct{}

func TestContext(t *testing.T) {
	ctx := context.WithValue(context.Background(), ctxKey{}, "value")
	var seen []string
	record := func(name string, ctx context.Context) {
		if ctx.Value(ctxKey{}) == "value" {
			seen = append(seen, name)
		}
	}
	config := &Config{
		Tags: map[string]*Schema{"foo": {
			Attributes: []SchemaAttribute{{
				Name: "bar",
				Validate: func(ctx context.Context, _ any, _ *Config, _ string) []ValidationError {
					record("attribute validate", ctx)
					return nil
				},
				Matches: MatchFunc(func(ctx context.Context, _ *Config) Matcher {
					record("matches", ctx)
					return nil
				}),
			}},
			Transform: func(ctx context.Context, node *Node, config *Config) (any, error) {
				record("schema transform", ctx)
				return node.TransformChildren(ctx, config)
			},
			Validate: func(ctx context.Context, _ *Node, _ *Config) []ValidationError {
				record("schema validate", ctx)
				return nil
			},
		}},
		Functions: map[string]*ConfigFunction{"fn": {
			Transform: func(ctx context.Context, _ *OrderedMap, _ *Config) (any, error) {
				record("function transform", ctx)
				return "x", nil
			},
		}},
		VariableFunc: func(ctx context.Context, _ []any) any {
			record("variable", ctx)
			return "y"
		},
	}
	doc := Parse("{% foo bar=\"z\" %}{% $v %} {% fn() %}{% /foo %}")
	if _, err := Validate(ctx, doc, config); err != nil {
		t.Fatal(err)
	}
	if _, err := Transform(ctx, doc, config); err != nil {
		t.Fatal(err)
	}
	want := "matches,attribute validate,schema validate,variable,function transform,schema transform"
	if got := strings.Join(seen, ","); got != want {
		t.Errorf("hooks that saw ctx: %s, want %s", got, want)
	}

	canceled, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := Transform(canceled, doc, config); !errors.Is(err, context.Canceled) {
		t.Errorf("Transform with a canceled context: %v", err)
	}
	if errs, err := Validate(canceled, doc, config); !errors.Is(err, context.Canceled) || len(errs) != 0 {
		t.Errorf("Validate with a canceled context: %v, %v", errs, err)
	}
}

// ast/walk.test.ts

func TestDescendants(t *testing.T) {
	shared := NewNode("node", nil, nil, "")
	slot := NewNode("slot", nil, []*Node{shared}, "")
	child := NewNode("paragraph", nil, []*Node{shared}, "")
	childSlot := NewNode("slot", nil, nil, "")
	child.Slots.Set("title", childSlot)
	root := NewNode("document", nil, []*Node{child}, "")
	root.Slots.Set("title", slot)

	want := []*Node{slot, shared, child, childSlot, shared}
	var got []*Node
	for n := range root.Descendants() {
		got = append(got, n)
	}
	var walked []*Node
	root.Walk(func(n *Node) { walked = append(walked, n) })
	for i, w := range want {
		if i >= len(got) || got[i] != w || i >= len(walked) || walked[i] != w {
			t.Fatalf("visit %d: Descendants %v, Walk %v", i, got, walked)
		}
	}
	if len(got) != len(want) || len(walked) != len(want) {
		t.Fatalf("visited %d and %d nodes, want %d", len(got), len(walked), len(want))
	}

	count := 0
	for n := range root.Descendants() {
		count++
		if n == child {
			break
		}
	}
	if count != 3 {
		t.Errorf("break after the third node visited %d", count)
	}
}

func TestSchemaAttributesMatchesMerge(t *testing.T) {
	attr := func(name string, required bool) SchemaAttribute {
		return SchemaAttribute{Name: name, Required: required}
	}
	for _, schema := range []*Schema{
		nil,
		{},
		{Attributes: []SchemaAttribute{attr("a", false), attr("b", true)}},
		{Attributes: []SchemaAttribute{attr("id", true), attr("a", false)}},
		{Attributes: []SchemaAttribute{attr("a", false), attr("b", false), attr("a", true)}},
		{Attributes: []SchemaAttribute{attr("a", false), attr("2", false), attr("class", true), attr("0", true)}},
	} {
		var want []SchemaAttribute
		if schema == nil {
			want = orderAttributes(GlobalAttributes)
		} else {
			want = orderAttributes(GlobalAttributes, schema.Attributes)
		}
		var got []SchemaAttribute
		for a := range schemaAttributes(schema) {
			got = append(got, a)
		}
		if len(got) != len(want) {
			t.Fatalf("%v: got %d attributes, want %d", schema, len(got), len(want))
		}
		for i := range want {
			if got[i].Name != want[i].Name || got[i].Required != want[i].Required {
				t.Errorf("%v: attribute %d = %+v, want %+v", schema, i, got[i], want[i])
			}
			if a, ok := schemaAttribute(schema, want[i].Name); !ok || a.Required != want[i].Required {
				t.Errorf("%v: schemaAttribute(%q) = %+v, %v", schema, want[i].Name, a, ok)
			}
		}
		if _, ok := schemaAttribute(schema, "missing"); ok {
			t.Errorf("%v: found a missing attribute", schema)
		}
	}
}

func TestIsArrayIndex(t *testing.T) {
	for k, want := range map[string]bool{
		"0": true, "7": true, "10": true, "4294967294": true,
		"": false, "00": false, "01": false, "-1": false, "+1": false, "1.0": false,
		"4294967295": false, "4294967296": false, "99999999999": false, "a": false, "1a": false,
	} {
		if got := isArrayIndex(k); got != want {
			t.Errorf("isArrayIndex(%q) = %v, want %v", k, got, want)
		}
	}
}

func TestOrderedMapOrderAndIndex(t *testing.T) {
	var m OrderedMap // the zero value is usable
	keys := []string{"b", "10", "a", "2", "c", "d", "e", "f", "g", "h", "0", "i", "j"}
	for i, k := range keys {
		m.Set(k, i)
	}
	m.Set("a", "updated") // replacing a value keeps the key's place
	want := []string{"0", "2", "10", "b", "a", "c", "d", "e", "f", "g", "h", "i", "j"}
	if got := m.Keys(); !slices.Equal(got, want) {
		t.Fatalf("Keys() = %v, want %v", got, want)
	}
	var got []string
	for k, v := range m.All() {
		got = append(got, k)
		if k == "a" && v != "updated" {
			t.Errorf("a = %v", v)
		}
		if k == "j" && v != 12 {
			t.Errorf("j = %v", v)
		}
	}
	if !slices.Equal(got, want) {
		t.Fatalf("All() = %v, want %v", got, want)
	}
	if m.Len() != len(keys) || !m.Has("j") || m.Has("z") || m.Get("2") != 3 {
		t.Errorf("Len %d, Has(j) %v, Has(z) %v, Get(2) %v", m.Len(), m.Has("j"), m.Has("z"), m.Get("2"))
	}
	if v, ok := m.Lookup("z"); ok || v != nil {
		t.Errorf("Lookup(z) = %v, %v", v, ok)
	}
	var nilMap *OrderedMap
	if nilMap.Len() != 0 || nilMap.Has("a") || nilMap.Get("a") != nil || nilMap.Keys() != nil {
		t.Error("nil map is not empty")
	}
	for range nilMap.All() {
		t.Error("nil map yielded")
	}
}
