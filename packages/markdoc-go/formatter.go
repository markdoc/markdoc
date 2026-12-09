package markdoc

// A port of packages/markdoc/src/formatter.ts. The JS generators yield
// strings, except that table rows are yielded as arrays of cell strings, so
// each piece here is a string or a row.

import (
	"math"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"markdoc.dev/markdoc/internal/js"
)

// FormatOptions configures Format.
type FormatOptions struct {
	// AllowIndentation indents the children of block tags by two spaces.
	AllowIndentation bool `json:"allowIndentation"`
	// MaxTagOpeningWidth is the width above which a block tag's attributes
	// are put on separate lines. Zero means 80.
	MaxTagOpeningWidth int `json:"maxTagOpeningWidth"`
	// OrderedListMode is "increment" to number ordered list items 1, 2, 3,
	// or "repeat" (the default) to number every item after the first 1.
	OrderedListMode string `json:"orderedListMode"`
}

type formatOptions struct {
	FormatOptions
	parent *Node
	indent int
	// markdown selects formatMarkdown's output; singleLine and tableCell
	// are its state.
	markdown, singleLine, tableCell bool
}

const (
	fmtSpace = " "
	fmtSep   = ", "
	fmtNL    = "\n"
	fmtOL    = "."
	fmtUL    = "-"

	maxTagOpeningWidth = 80
)

func increment(o formatOptions, n int) formatOptions {
	o.indent += n
	return o
}

// Format prints an AST, or a value from one, as Markdoc source.
func Format(v any, opts *FormatOptions) string {
	var o formatOptions
	if opts != nil {
		o.FormatOptions = *opts
	}
	return format(v, o)
}

func format(v any, o formatOptions) string {
	var b pieces
	formatValue(&b, v, o)
	return strings.TrimLeftFunc(b.take(0), js.IsWhitespace)
}

// A piece is a string the JS formatter yields, or a table row, which it
// yields as an array of cells.
type piece struct {
	s     string
	row   []string
	isRow bool
}

// String converts a piece to a string as JS string concatenation does.
func (p piece) String() string {
	if p.isRow {
		return strings.Join(p.row, ",")
	}
	return p.s
}

// pieces collects what a format yields in one buffer. Each formatting
// function appends its node's pieces, and one that post-processes its
// children's pieces works on those appended since a mark, so that pieces
// aren't copied up through every ancestor.
type pieces struct{ list []piece }

func (b *pieces) add(ss ...string) {
	for _, s := range ss {
		b.list = append(b.list, piece{s: s})
	}
}

func (b *pieces) addRow(row []string) {
	b.list = append(b.list, piece{row: row, isRow: true})
}

func (b *pieces) mark() int { return len(b.list) }

// take removes the pieces since mark m and returns them joined.
func (b *pieces) take(m int) string {
	var s string
	switch len(b.list) - m {
	case 0:
	case 1:
		s = b.list[m].String()
	default:
		var sb strings.Builder
		for _, p := range b.list[m:] {
			if p.isRow {
				sb.WriteString(p.String())
			} else {
				sb.WriteString(p.s)
			}
		}
		s = sb.String()
	}
	clear(b.list[m:])
	b.list = b.list[:m]
	return s
}

// trimStart drops the leading pieces since mark m that are only whitespace
// and trims the start of the first one that isn't.
func (b *pieces) trimStart(m int) {
	for i := m; i < len(b.list); i++ {
		if s := strings.TrimLeftFunc(b.list[i].String(), js.IsWhitespace); s != "" {
			b.list[m] = piece{s: s}
			n := copy(b.list[m+1:], b.list[i+1:])
			clear(b.list[m+1+n:])
			b.list = b.list[:m+1+n]
			return
		}
	}
	clear(b.list[m:])
	b.list = b.list[:m]
}

// inline replaces the pieces since mark m with their trimmed join.
func (b *pieces) inline(m int) { b.add(js.Trim(b.take(m))) }

func formatChildren(b *pieces, n *Node, o formatOptions) {
	for _, child := range n.Children {
		formatValue(b, child, o)
	}
}

func formatTableRow(items []string) string {
	return "| " + strings.Join(items, " | ") + " |"
}

// formatScalar formats an attribute value. ok is false for Undefined.
func formatScalar(v any) (string, bool) {
	switch v := v.(type) {
	case UndefinedType:
		return "", false
	case *Node, *Variable, *Function:
		return format(v, formatOptions{}), true
	case nil:
		return "null", true
	case string:
		return string(jsonStringWTF8(v)), true
	case bool:
		return strconv.FormatBool(v), true
	case *OrderedMap, map[string]any:
		keys, values := objectEntries(v)
		parts := make([]string, len(keys))
		for i, k := range keys {
			value, ok := formatScalar(values[i])
			if !ok {
				value = "undefined"
			}
			if isIdentifier(k) {
				parts[i] = k + ": " + value
			} else {
				parts[i] = `"` + k + `": ` + value
			}
		}
		return "{" + strings.Join(parts, fmtSep) + "}", true
	}
	if items, ok := js.AsArray(v); ok {
		parts := make([]string, len(items))
		for i, x := range items {
			parts[i], _ = formatScalar(x)
		}
		return "[" + strings.Join(parts, fmtSep) + "]", true
	}
	s, ok, _ := jsonStringify(v, "")
	return s, ok
}

func isIdentifier(s string) bool {
	if s == "" {
		return false
	}
	for i := 0; i < len(s); i++ {
		c := s[i]
		if !js.IsASCIILetter(c) && (c < '0' || c > '9') && c != '_' && c != '-' {
			return false
		}
	}
	return true
}

func formatAnnotationValue(a AttributeValue) (string, bool) {
	value, ok := formatScalar(a.Value)
	if !ok {
		return "", false
	}
	if a.Name == "primary" {
		return value, true
	}
	if s, isString := a.Value.(string); a.Name == "id" && isString && isIdentifier(s) {
		return "#" + s, true
	}
	if a.Type == "class" && isIdentifier(a.Name) {
		return "." + a.Name, true
	}
	return a.Name + "=" + value, true
}

// formatAttributes returns the formatted attributes, leaving out undefined
// values.
func formatAttributes(n *Node) []string {
	var out []string
	add := func(s string, ok bool) {
		if ok {
			out = append(out, s)
		}
	}
	for key := range n.Attributes.All() {
		value := n.Attributes.Get(key)
		// A class that isn't a valid identifier is formatted as a regular
		// attribute, without the '.' sigil.
		if key == "class" && isObject(value) && !isAst(value) {
			names, _ := objectEntries(value)
			for _, name := range names {
				add(formatAnnotationValue(AttributeValue{Type: "class", Name: name, Value: value}))
			}
		} else {
			add(formatAnnotationValue(AttributeValue{Type: "attribute", Name: key, Value: value}))
		}
	}
	return out
}

func formatAnnotations(b *pieces, n *Node) {
	if len(n.Annotations) == 0 {
		return
	}
	parts := make([]string, len(n.Annotations))
	for i, a := range n.Annotations {
		parts[i], _ = formatAnnotationValue(a)
	}
	b.add(tagOpen+fmtSpace, strings.Join(parts, fmtSpace), fmtSpace+tagClose)
}

func formatVariable(out *pieces, v *Variable) {
	var b strings.Builder
	for i, p := range v.Path {
		s, isString := p.(string)
		switch {
		case i == 0:
			b.WriteString(js.ToString(p))
		case isString && isIdentifier(s):
			b.WriteString("." + s)
		case !isString:
			b.WriteString("[" + js.ToString(p) + "]")
		default:
			b.WriteString(`["` + s + `"]`)
		}
	}
	out.add("$", b.String())
}

func formatFunction(b *pieces, f *Function) {
	_, values := objectEntries(f.Parameters)
	parts := make([]string, len(values))
	for i, v := range values {
		parts[i], _ = formatScalar(v)
	}
	b.add(f.Name, "(", strings.Join(parts, fmtSep), ")")
}

func escapeNBSP(s string) string { return strings.ReplaceAll(s, "\u00a0", "&nbsp;") }

// escapeChars puts a backslash before every character of s in chars.
func escapeChars(s, chars string) string {
	var b strings.Builder
	for _, r := range s {
		if strings.ContainsRune(chars, r) {
			b.WriteByte('\\')
		}
		b.WriteRune(r)
	}
	return escapeNBSP(b.String())
}

// escapeBlockStart escapes the first match of /^\*|#+\s|^>/ in s, which
// would otherwise start a list item, heading or blockquote.
func escapeBlockStart(s string) string {
	if strings.HasPrefix(s, "*") || strings.HasPrefix(s, ">") {
		return escapeNBSP(`\` + s)
	}
	for i := 0; i < len(s); {
		if s[i] != '#' {
			i++
			continue
		}
		j := i
		for j < len(s) && s[j] == '#' {
			j++
		}
		if r, _ := utf8.DecodeRuneInString(s[j:]); j < len(s) && js.IsWhitespace(r) {
			return escapeNBSP(s[:i] + `\` + s[i:])
		}
		i = j
	}
	return escapeNBSP(s)
}

var wrappingTypes = map[string]bool{"strong": true, "em": true, "s": true}

func formatNode(b *pieces, n *Node, o formatOptions) {
	no := o
	no.parent = n
	indent := strings.Repeat(fmtSpace, no.indent)

	switch n.Type {
	case "document":
		if fm, ok := n.Attributes.Get("frontmatter").(string); ok && fm != "" {
			b.add("---" + fmtNL + fm + fmtNL + "---" + fmtNL + fmtNL)
		}
		m := b.mark()
		formatChildren(b, n, no)
		b.trimStart(m)
	case "heading":
		level := 1
		if f, ok := js.ToNumber(n.Attributes.Get("level")); ok && f != 0 {
			level = int(f)
		}
		b.add(fmtNL, indent, strings.Repeat("#", max(level, 0)), fmtSpace)
		m := b.mark()
		formatChildren(b, n, no)
		b.trimStart(m)
		formatAnnotations(b, n)
		b.add(fmtNL)
	case "paragraph":
		b.add(fmtNL)
		formatChildren(b, n, no)
		formatAnnotations(b, n)
		b.add(fmtNL)
	case "inline":
		b.add(indent)
		formatChildren(b, n, no)
	case "image":
		b.add("!", "[")
		formatValue(b, attributeOrUndefined(n, "alt"), no)
		b.add("]", "(")
		if src, ok := n.Attributes.Get("src").(string); ok {
			b.add(escapeChars(src, "()"))
		} else {
			formatValue(b, attributeOrUndefined(n, "src"), no)
		}
		if title := n.Attributes.Get("title"); js.Truthy(title) {
			b.add(fmtSpace + `"` + js.ToString(title) + `"`)
		}
		b.add(")")
	case "link":
		m := b.mark()
		formatChildren(b, n, no)
		children := b.take(m)
		href := n.Attributes.Get("href")
		title := n.Attributes.Get("title")

		// https://spec.commonmark.org/0.31.2/#autolinks
		if h, ok := href.(string); ok && children == h && !js.Truthy(title) {
			b.add("<" + h + ">")
			break
		}

		b.add("[", children, "]", "(")
		if h, ok := href.(string); ok {
			b.add(escapeChars(h, "()"))
		} else {
			formatValue(b, attributeOrUndefined(n, "href"), no)
		}
		if js.Truthy(title) {
			b.add(fmtSpace + `"` + js.ToString(title) + `"`)
		}
		b.add(")")
	case "text":
		content := n.Attributes.Get("content")
		if isAst(content) {
			b.add(tagOpen + fmtSpace)
			formatValue(b, content, no)
			b.add(fmtSpace + tagClose)
			break
		}
		s := js.ToString(content)
		if o.parent != nil && wrappingTypes[o.parent.Type] {
			// Escape **strong**, _em_, and ~~s~~
			b.add(escapeChars(s, "*_~"))
		} else {
			// Escape > blockquote, * list item, and heading
			b.add(escapeBlockStart(s))
		}
	case "blockquote":
		prefix := fmtNL + indent + ">" + fmtSpace
		inner := make([]string, len(n.Children))
		for i, child := range n.Children {
			co := no
			co.indent = 0
			m := b.mark()
			formatValue(b, child, co)
			inner[i] = js.Trim(strings.TrimLeftFunc(b.take(m), js.IsWhitespace))
		}
		b.add(prefix + strings.ReplaceAll(strings.Join(inner, fmtNL+fmtNL), fmtNL, prefix) + fmtNL)
	case "hr":
		b.add(fmtNL, indent, "---", fmtNL)
	case "fence":
		b.add(fmtNL, indent)
		content := js.ToString(n.Attributes.Get("content"))
		longest := 0
		for i := 0; i < len(content); {
			if content[i] != '`' {
				i++
				continue
			}
			j := i
			for j < len(content) && content[j] == '`' {
				j++
			}
			if j-i >= 3 {
				longest = max(longest, j-i)
			}
			i = j
		}
		boundary := "```"
		if longest > 0 {
			boundary = strings.Repeat("`", longest+1)
		}
		b.add(boundary)
		if language := n.Attributes.Get("language"); js.Truthy(language) {
			b.add(js.ToString(language))
		}
		if len(n.Annotations) > 0 {
			b.add(fmtSpace)
		}
		formatAnnotations(b, n)
		b.add(fmtNL, indent, strings.ReplaceAll(content, fmtNL, fmtNL+indent))
		if !strings.HasSuffix(content, fmtNL) {
			b.add(fmtNL)
		}
		b.add(boundary, fmtNL)
	case "tag":
		if !n.Inline {
			b.add(fmtNL, indent)
		}
		open := tagOpen + fmtSpace
		tag := append([]string{open + n.Tag}, formatAttributes(n)...)
		inlineTag := strings.Join(tag, fmtSpace)

		width := o.MaxTagOpeningWidth
		if width == 0 {
			width = maxTagOpeningWidth
		}
		isLongTagOpening := utf16Len([]rune(inlineTag))+len(open)*2 > width

		opening := inlineTag
		if !n.Inline && isLongTagOpening {
			// {% tag attributes={...} %}
			opening = strings.Join(tag, fmtNL+strings.Repeat(fmtSpace, len(open))+indent)
		}
		closing := "/"
		if len(n.Children) > 0 {
			closing = ""
		}
		b.add(opening + fmtSpace + closing + tagClose)

		if len(n.Children) > 0 {
			co := no
			if no.AllowIndentation {
				co = increment(no, 2)
			}
			formatChildren(b, n, co)
			if !n.Inline {
				b.add(indent)
			}
			// {% /tag %}
			b.add(tagOpen + fmtSpace + "/" + n.Tag + fmtSpace + tagClose)
		}
		if !n.Inline {
			b.add(fmtNL)
		}
	case "list":
		isLoose := false
		for _, item := range n.Children {
			for _, c := range item.Children {
				if c.Type == "paragraph" {
					isLoose = true
				}
			}
		}

		for i, item := range n.Children {
			prefix := listPrefix(n, i, o)
			m := b.mark()
			formatValue(b, item, increment(no, utf16Len([]rune(prefix))+1))
			d := strings.TrimLeftFunc(b.take(m), js.IsWhitespace)
			if !isLoose || i == len(n.Children)-1 {
				d = js.Trim(d)
			}
			b.add(fmtNL + indent + prefix + " " + d)
		}
		b.add(fmtNL)
	case "item":
		for i, child := range n.Children {
			formatValue(b, child, no)
			if i == 0 {
				formatAnnotations(b, n)
			}
		}
	case "strong":
		marker := markerOr(n, "**")
		b.add(marker)
		m := b.mark()
		formatChildren(b, n, no)
		b.inline(m)
		b.add(marker)
	case "em":
		marker := markerOr(n, "*")
		b.add(marker)
		m := b.mark()
		formatChildren(b, n, no)
		b.inline(m)
		b.add(marker)
	case "code":
		b.add("`")
		m := b.mark()
		formatValue(b, attributeOrUndefined(n, "content"), no)
		b.inline(m)
		b.add("`")
	case "s":
		b.add("~~")
		m := b.mark()
		formatChildren(b, n, no)
		b.inline(m)
		b.add("~~")
	case "hardbreak":
		b.add(`\`+fmtNL, indent)
	case "softbreak":
		b.add(fmtNL, indent)
	case "table":
		formatTable(b, n, o, no, indent)
	case "thead":
		m := b.mark()
		formatChildren(b, n, no)
		if len(b.list) > m {
			first := b.list[m]
			clear(b.list[m+1:])
			b.list = append(b.list[:m], first)
		} else {
			b.addRow([]string{})
		}
	case "tr":
		m := b.mark()
		formatChildren(b, n, no)
		cells := make([]string, len(b.list)-m)
		for i, p := range b.list[m:] {
			cells[i] = p.String()
		}
		b.take(m)
		b.addRow(cells)
	case "td", "th":
		m := b.mark()
		formatChildren(b, n, no)
		formatAnnotations(b, n)
		b.inline(m)
	case "tbody":
		formatChildren(b, n, no)
	case "comment":
		b.add("<!-- " + js.ToString(n.Attributes.Get("content")) + " -->\n")
	}
}

func markerOr(n *Node, fallback string) string {
	if m := n.Attributes.Get("marker"); !js.IsNullish(m) {
		return js.ToString(m)
	}
	return fallback
}

func listPrefix(n *Node, i int, o formatOptions) string {
	if !js.Truthy(n.Attributes.Get("ordered")) {
		return markerOr(n, fmtUL)
	}

	// Must be an ordered list now
	number := "1"
	var start any = 1.0
	if s := n.Attributes.Get("start"); !js.IsNullish(s) {
		start = s
	}
	if i == 0 {
		number = js.ToString(start)
	}
	if o.OrderedListMode == "increment" {
		number = js.FormatNumber(parseInt(js.ToString(start)) + float64(i))
	}
	return number + markerOr(n, fmtOL)
}

// parseInt is JS parseInt(s) for base 10.
func parseInt(s string) float64 {
	s = strings.TrimLeftFunc(s, js.IsWhitespace)
	sign := 1.0
	if strings.HasPrefix(s, "-") || strings.HasPrefix(s, "+") {
		if s[0] == '-' {
			sign = -1
		}
		s = s[1:]
	}
	end := 0
	for end < len(s) && s[end] >= '0' && s[end] <= '9' {
		end++
	}
	if end == 0 {
		return math.NaN()
	}
	f, _ := strconv.ParseFloat(s[:end], 64)
	return sign * f
}

func formatTable(b *pieces, n *Node, o, no formatOptions, indent string) {
	m := b.mark()
	formatChildren(b, n, increment(no, 2))
	table := slices.Clone(b.list[m:])
	b.take(m)

	if o.parent != nil && o.parent.Type == "tag" && o.parent.Tag == "table" {
		for i, row := range table {
			// format tags like "if" in the middle of a table list
			if !row.isRow {
				if js.Trim(row.s) != "" {
					b.add(fmtNL, row.s)
				}
				continue
			}
			if i != 0 {
				b.add(fmtNL, indent+"---")
			}
			for _, d := range row.row {
				b.add(fmtNL + indent + fmtUL + " " + d)
			}
		}
		b.add(fmtNL)
		return
	}

	rows := make([][]string, len(table))
	var widths []int
	for r, p := range table {
		row := p.row
		if !p.isRow {
			row = strings.Split(p.s, "")
		}
		rows[r] = row
		for i, cell := range row {
			w := utf16Len([]rune(cell))
			if i >= len(widths) {
				widths = append(widths, w)
			} else {
				widths[i] = max(widths[i], w)
			}
		}
	}
	if len(rows) == 0 {
		return
	}
	pad := func(row []string) []string {
		out := make([]string, len(row))
		for i, cell := range row {
			out[i] = cell + strings.Repeat(fmtSpace, widths[i]-utf16Len([]rune(cell)))
		}
		return out
	}
	head := rows[0]
	separator := make([]string, len(head))
	for i := range head {
		separator[i] = strings.Repeat("-", widths[i])
	}
	b.add(fmtNL, formatTableRow(pad(head)), fmtNL, formatTableRow(separator), fmtNL)
	for _, row := range rows[1:] {
		b.add(formatTableRow(pad(row)), fmtNL)
	}
}

func formatValue(b *pieces, v any, o formatOptions) {
	switch v := v.(type) {
	case nil, UndefinedType:
		return
	case string:
		b.add(v)
		return
	case bool:
		b.add(strconv.FormatBool(v))
		return
	case []any:
		for _, x := range v {
			formatValue(b, x, o)
		}
		return
	case []*Node:
		for _, x := range v {
			formatValue(b, x, o)
		}
		return
	case *Function:
		if o.markdown {
			markdownErrorf("Cannot render an unresolved Function as Markdown")
		}
		formatFunction(b, v)
		return
	case *Node:
		if o.markdown {
			formatMarkdownNode(b, v, o)
		} else {
			formatNode(b, v, o)
		}
		return
	case *Variable:
		if o.markdown {
			markdownErrorf("Cannot render an unresolved Variable as Markdown")
		}
		formatVariable(b, v)
		return
	}
	if f, ok := js.ToNumber(v); ok {
		b.add(js.FormatNumber(f))
	}
}
