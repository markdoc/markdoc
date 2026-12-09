package markdoc

// Ports of packages/markdoc/src/tokenizer/plugins/{annotations,frontmatter}.ts
// as goldmark parsers.

import (
	"bytes"
	"reflect"
	"regexp"
	"strings"
	"unicode/utf8"

	gast "github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/parser"
	"github.com/yuin/goldmark/text"
	"github.com/yuin/goldmark/util"
	"markdoc.dev/markdoc/internal/js"
)

const (
	tagOpen  = "{%"
	tagClose = "%}"
)

// createToken builds a token from tag content, as annotations.ts does.
// contentStart is a UTF-16 offset, or nil when JS passes none.
func createToken(content string, contentStart *int) *mdToken {
	res, err := parseTagContent(content)
	if err == nil {
		return &mdToken{Type: res.Type, Nesting: res.Nesting, Info: content, Meta: metaFrom(res)}
	}
	se := err.(*syntaxError)
	var loc *Location
	// JS tests `contentStart ?`, so an offset of 0 also yields null.
	if contentStart != nil && *contentStart != 0 {
		loc = &Location{
			Start: LocationEdge{Offset: intp(se.Start + *contentStart)},
			End:   LocationEdge{Offset: intp(se.End + *contentStart)},
		}
	}
	return &mdToken{Type: "error", Meta: &tokenMeta{Error: &tokenError{Message: se.Message, Location: loc}}}
}

func metaFrom(res *tagResult) *tokenMeta {
	return &tokenMeta{Tag: res.Meta.Tag, Attributes: res.Meta.Attributes, Variable: res.Meta.Variable}
}

// findTagEnd mirrors utils.ts findTagEnd, returning -1 for null.
func findTagEnd(content string, start int) int {
	const (
		normal = iota
		str
		escape
	)
	state := normal
	for pos := start; pos < len(content); pos++ {
		ch := content[pos]
		switch state {
		case str:
			switch ch {
			case '"':
				state = normal
			case '\\':
				state = escape
			}
		case escape:
			state = str
		case normal:
			if ch == '"' {
				state = str
			} else if strings.HasPrefix(content[pos:], tagClose) {
				return pos
			}
		}
	}
	return -1
}

// utf16Cursor converts byte offsets in s to UTF-16 offsets, counting on from
// the previous offset, so converting increasing offsets is linear overall.
// Offsets must be next to an ASCII byte, or at either end of s: no rune
// decoded from s spans an ASCII byte, so counting in pieces split there
// gives the same result as counting from the start.
type utf16Cursor struct {
	s    string
	b, u int
}

func (c *utf16Cursor) offset(b int) int {
	if b < c.b {
		c.b, c.u = 0, 0
	}
	c.u += utf16Count(c.s[c.b:b])
	c.b = b
	return c.u
}

// utf16Count returns the UTF-16 length of s, counting each invalid byte as
// one unit as converting it to []rune does.
func utf16Count(s string) int {
	n := 0
	for i := 0; i < len(s); {
		if s[i] < utf8.RuneSelf {
			n++
			i++
			continue
		}
		r, size := utf8.DecodeRuneInString(s[i:])
		if r >= 0x10000 {
			n += 2
		} else {
			n++
		}
		i += size
	}
	return n
}

var blockSourceKey = parser.NewContextKey()

// blockSource is the document the annotations block rule reads, converted to
// a string once per parse, with a cursor for UTF-16 offsets in it. Converting
// and counting from the start for each tag made parsing quadratic.
type blockSource struct {
	data    []byte
	src     string
	offsets utf16Cursor
}

func blockSourceFor(reader text.Reader, pc parser.Context) *blockSource {
	data := reader.Source()
	if s, ok := pc.Get(blockSourceKey).(*blockSource); ok &&
		len(s.data) == len(data) && (len(data) == 0 || &s.data[0] == &data[0]) {
		return s
	}
	src := string(data)
	s := &blockSource{data: data, src: src, offsets: utf16Cursor{s: src}}
	pc.Set(blockSourceKey, s)
	return s
}

// blockTagEnd checks the annotations block rule's conditions for a tag at
// start: its end must be at or past the end of the line's content.
func blockTagEnd(src string, start int) (int, bool) {
	finish := len(src)
	if i := strings.IndexByte(src[start:], '\n'); i >= 0 {
		finish = start + i
	}
	tagEnd := findTagEnd(src, start)
	// JS trims src.slice(0, finish), so leading document whitespace counts.
	lastPossible := len(js.Trim(src[:finish]))
	if tagEnd < 0 || tagEnd < lastPossible-len(tagClose) {
		return 0, false
	}
	if strings.HasPrefix(js.Trim(jsSlice(src, start+len(tagOpen), tagEnd)), "$") {
		return 0, false
	}
	return tagEnd, true
}

// Block-level tags: the `annotations` block rule.

var kindAnnotationBlock = gast.NewNodeKind("MarkdocAnnotationBlock")

type annotationBlock struct {
	gast.BaseBlock
	token *mdToken
}

func (n *annotationBlock) Kind() gast.NodeKind { return kindAnnotationBlock }
func (n *annotationBlock) Dump(src []byte, level int) {
	gast.DumpHelper(n, src, level, map[string]string{"type": n.token.Type}, nil)
}

type annotationBlockParser struct{}

func (p *annotationBlockParser) Trigger() []byte { return []byte{'{'} }

func (p *annotationBlockParser) Open(parent gast.Node, reader text.Reader, pc parser.Context) (gast.Node, parser.State) {
	source := blockSourceFor(reader, pc)
	src := source.src
	lineNum, seg := reader.Position()
	offset := pc.BlockOffset()
	if offset < 0 {
		// goldmark compares indentation width with the line's byte length,
		// so a short tab-indented line is wrongly treated as blank.
		line, _ := reader.PeekLine()
		_, offset = util.IndentWidth(line, reader.LineOffset())
	}
	// The line starts with seg.Padding spaces for a tab a container's
	// indentation took part of, which seg.Start is past.
	start := seg.Start + max(offset-seg.Padding, 0)
	if !strings.HasPrefix(src[start:], tagOpen) {
		return nil, parser.NoChildren
	}
	// markdown-it's paragraph rule treats lines indented 4+ columns as
	// continuations before it checks whether another block interrupts.
	// A table ends at such a line instead, and the tag starts a new block.
	// On a lazy line past a blockquote, markdown-it's blockquote rule checks
	// for a terminating tag without that indentation rule.
	if last := pc.LastOpenedBlock().Node; pc.BlockIndent() > 3 && gast.IsParagraph(last) &&
		tableBodyStart(reader.Source(), last.Lines()) == 0 && !lazyInBlockquote(last, parent) {
		return nil, parser.NoChildren
	}
	tagEnd, ok := blockTagEnd(src, start)
	if !ok {
		return nil, parser.NoChildren
	}

	lines := strings.Count(src[start:tagEnd+len(tagClose)], "\n") + 1
	// markdown-it reads the tag from getLines, which drops container
	// prefixes from the lines after the first.
	text := src[start:]
	if lines > 1 {
		raw := strings.SplitN(src[start:], "\n", lines+1)[:lines]
		for i := 1; i < len(raw); i++ {
			if stripped, ok := stripContainers(raw[i], parent); ok {
				raw[i] = stripped
			}
		}
		text = strings.Join(raw, "\n")
	}
	contentEnd := findTagEnd(text, 0)
	if contentEnd < 0 {
		return nil, parser.NoChildren
	}
	content := js.Trim(jsSlice(text, len(tagOpen), contentEnd))
	if strings.HasPrefix(content, "$") {
		return nil, parser.NoChildren
	}

	contentStart := source.offsets.offset(start + len(tagOpen))
	token := createToken(content, &contentStart)
	token.Map = []int{lineNum, lineNum + lines}
	// markdown-it skips the tag's lines whatever they contain, even lines
	// that would end the enclosing container, so consume them here.
	for i := 1; i < lines; i++ {
		reader.AdvanceLine()
	}
	return &annotationBlock{token: token}, parser.NoChildren
}

func (p *annotationBlockParser) Continue(gast.Node, text.Reader, parser.Context) parser.State {
	return parser.Close
}

func (p *annotationBlockParser) Close(gast.Node, text.Reader, parser.Context) {}
func (p *annotationBlockParser) CanInterruptParagraph() bool                  { return true }
func (p *annotationBlockParser) CanAcceptIndentedLine() bool                  { return true }

// lazyInBlockquote reports whether a line continuing paragraph p from
// parent passes over a blockquote that did not continue.
func lazyInBlockquote(p, parent gast.Node) bool {
	for n := p.Parent(); n != nil && n != parent; n = n.Parent() {
		if _, ok := n.(*gast.Blockquote); ok {
			return true
		}
	}
	return false
}

// Inline tags: the `containers` inline rule.

var kindAnnotationInline = gast.NewNodeKind("MarkdocAnnotationInline")

type annotationInline struct {
	gast.BaseInline
	token *mdToken
}

func (n *annotationInline) Kind() gast.NodeKind { return kindAnnotationInline }
func (n *annotationInline) Dump(src []byte, level int) {
	gast.DumpHelper(n, src, level, map[string]string{"type": n.token.Type}, nil)
}

type annotationInlineParser struct{}

func (p *annotationInlineParser) Trigger() []byte { return []byte{'{'} }

func (p *annotationInlineParser) Parse(parent gast.Node, block text.Reader, pc parser.Context) gast.Node {
	line, _ := block.PeekLine()
	if !bytes.HasPrefix(line, []byte(tagOpen)) {
		return nil
	}
	// Tags may span lines, so scan across the block's remaining lines.
	savedLine, savedSeg := block.Position()
	var buf strings.Builder
	for {
		buf.Write(line)
		if end := findTagEnd(buf.String(), 0); end >= 0 {
			content := jsSlice(buf.String(), len(tagOpen), end)
			// Advance to just past the closing delimiter on the current line.
			consumed := len(line) - (buf.Len() - (end + len(tagClose)))
			block.Advance(consumed)
			token := createToken(js.Trim(content), nil)
			scopesFor(parent, pc).push(token.Nesting)
			return &annotationInline{token: token}
		}
		block.AdvanceLine()
		next, _ := block.PeekLine()
		if next == nil {
			block.SetPosition(savedLine, savedSeg)
			return nil
		}
		line = next
	}
}

// Frontmatter

var kindFrontmatter = gast.NewNodeKind("MarkdocFrontmatter")

type frontmatterBlock struct {
	gast.BaseBlock
	token     *mdToken
	remaining int
}

func (n *frontmatterBlock) Kind() gast.NodeKind        { return kindFrontmatter }
func (n *frontmatterBlock) Dump(src []byte, level int) { gast.DumpHelper(n, src, level, nil, nil) }

type frontmatterParser struct{}

func (p *frontmatterParser) Trigger() []byte { return []byte{'-'} }

func (p *frontmatterParser) Open(parent gast.Node, reader text.Reader, _ parser.Context) (gast.Node, parser.State) {
	lineNum, _ := reader.Position()
	if lineNum != 0 || parent.Kind() != gast.KindDocument {
		return nil, parser.NoChildren
	}
	src := string(reader.Source())
	starts := lineStarts(reader.Source())
	lineMax := countLines(reader.Source())
	get := func(n int) (string, int, int) {
		b := starts[n]
		e := len(src)
		if n+1 < len(starts) {
			e = starts[n+1] - 1
		}
		return js.Trim(src[b:e]), b, e
	}
	if l, _, _ := get(0); l != "---" {
		return nil, parser.NoChildren
	}
	_, _, firstEnd := get(0)
	for closing := 1; closing < lineMax; closing++ {
		if l, b, _ := get(closing); l == "---" {
			token := &mdToken{Type: "frontmatter", Content: js.Trim(src[firstEnd:b]), Map: []int{0, closing}, Hidden: true}
			return &frontmatterBlock{token: token, remaining: closing}, parser.NoChildren
		}
	}
	return nil, parser.NoChildren
}

func (p *frontmatterParser) Continue(node gast.Node, _ text.Reader, _ parser.Context) parser.State {
	n := node.(*frontmatterBlock)
	if n.remaining > 0 {
		n.remaining--

		return parser.Continue | parser.NoChildren
	}
	return parser.Close
}

func (p *frontmatterParser) Close(gast.Node, text.Reader, parser.Context) {}
func (p *frontmatterParser) CanInterruptParagraph() bool                  { return false }
func (p *frontmatterParser) CanAcceptIndentedLine() bool                  { return false }

// countLines counts lines the way markdown-it's StateBlock does.
func countLines(src []byte) int {
	if len(src) == 0 {
		return 0
	}
	n := bytes.Count(src, []byte{'\n'})
	// A last line without a newline counts unless it is only spaces and
	// tabs: StateBlock's indentation scan skips its end-of-input check.
	last := src[bytes.LastIndexByte(src, '\n')+1:]
	if len(bytes.Trim(last, " \t")) > 0 {
		n++
	}
	return n
}

// annotateFences is the annotations plugin's core rule.
func annotateFences(tokens []*mdToken) {
	for _, t := range tokens {
		if t.Type != "fence" || t.Map == nil {
			continue
		}
		if start := strings.Index(t.Info, tagOpen); start >= 0 {
			end := findTagEnd(t.Info, start)
			content := t.Info[start+len(tagOpen):]
			if end >= 0 {
				content = jsSlice(t.Info, start+len(tagOpen), end)
			}
			res, err := parseTagContent(js.Trim(content))
			if err != nil {
				t.Errors = append(t.Errors, ValidationError{
					ID: "fence-tag-error", Level: LevelError,
					Message: "Syntax error in fence tag: " + err.Error(),
				})
			} else {
				t.Meta = metaFrom(res)
			}
		}
		if t.Meta != nil {
			skip := false
			for _, a := range t.Meta.Attributes {
				if a.Name == "process" && !js.Truthy(a.Value) {
					skip = true
				}
			}
			if skip {
				continue
			}
		}
		t.Children = parseTags(t.Content, t.Map[0])
	}
}

// parseTags mirrors utils.ts parseTags. Positions are UTF-16 offsets.
func parseTags(content string, firstLine int) []*mdToken {
	line := firstLine + 1
	var output []*mdToken
	start := 0
	// Line starts and tag starts each increase, so each gets a cursor.
	lineStarts, tagStarts := utf16Cursor{s: content}, utf16Cursor{s: content}

	for pos := 0; pos < len(content); pos++ {
		if content[pos] == '\n' {
			line++
			continue
		}
		if !strings.HasPrefix(content[pos:], tagOpen) {
			continue
		}
		end := findTagEnd(content, pos)
		if end < 0 {
			pos += len(tagOpen)
			continue
		}

		text := content[pos : end+len(tagClose)]
		inner := jsSlice(content, pos+len(tagOpen), end)
		lineStart := strings.LastIndex(content[:pos+1], "\n")
		lineEnd := strings.Index(content[end:], "\n")
		if lineEnd >= 0 {
			lineEnd += end
		}
		lineContent := jsSlice(content, lineStart, lineEnd)

		lineStartU := -1
		if lineStart >= 0 {
			lineStartU = lineStarts.offset(lineStart)
		}
		contentStart := tagStarts.offset(pos) - lineStartU
		tag := parseTagToken(js.Trim(inner), line, contentStart)

		precedingTextEnd := pos
		if js.Trim(lineContent) == text {
			precedingTextEnd = lineStart
		}
		output = append(output, &mdToken{Type: "text", Content: jsSlice(content, start, precedingTextEnd)})

		tag.Map = []int{line, line + 1}
		tag.Position = &[2]int{contentStart, contentStart + utf16Len([]rune(text))}
		tag.Info = text
		output = append(output, tag)

		start = end + len(tagClose)
		pos = start - 1
	}
	output = append(output, &mdToken{Type: "text", Content: content[start:]})
	return output
}

func parseTagToken(content string, line, contentStart int) *mdToken {
	res, err := parseTagContent(content)
	if err == nil {
		return &mdToken{Type: res.Type, Nesting: res.Nesting, Meta: metaFrom(res)}
	}
	se := err.(*syntaxError)
	return &mdToken{Type: "error", Meta: &tokenMeta{Error: &tokenError{
		Message: se.Message,
		Location: &Location{
			Start: LocationEdge{Line: intp(line), Character: intp(se.Start + contentStart)},
			End:   LocationEdge{Line: intp(line + 1), Character: intp(se.End + contentStart)},
		},
	}}}
}

// jsSlice implements String.prototype.slice on byte offsets, where -1
// stands for JS's negative indices counted from the end.
func jsSlice(s string, start, end int) string {
	n := len(s)
	norm := func(i int) int {
		if i < 0 {
			i += n
			if i < 0 {
				i = 0
			}
		}
		if i > n {
			i = n
		}
		return i
	}
	a, b := norm(start), norm(end)
	if a >= b {
		return ""
	}
	return s[a:b]
}

// Code spans: markdown-it's `backticks` rule. markdown-it keeps the
// indentation of continuation lines in inline content, so the content is
// rebuilt from the source rather than goldmark's trimmed line segments.

var kindCodeSpan = gast.NewNodeKind("MarkdocCodeSpan")

type codeSpan struct {
	gast.BaseInline
	content, markup string
}

func (n *codeSpan) Kind() gast.NodeKind        { return kindCodeSpan }
func (n *codeSpan) Dump(src []byte, level int) { gast.DumpHelper(n, src, level, nil, nil) }

type codeSpanParser struct{}

func (p *codeSpanParser) Trigger() []byte { return []byte{'`'} }

func (p *codeSpanParser) Parse(parent gast.Node, block text.Reader, _ parser.Context) gast.Node {
	src := block.Source()
	line, seg := block.PeekLine()
	opener := 0
	for opener < len(line) && line[opener] == '`' {
		opener++
	}
	savedLine, savedSeg := block.Position()
	block.Advance(opener)

	var content strings.Builder
	first := true
	for {
		line, seg = block.PeekLine()
		if line == nil {
			block.SetPosition(savedLine, savedSeg)
			block.Advance(opener)
			return gast.NewTextSegment(savedSeg.WithStop(savedSeg.Start + opener))
		}
		if !first {
			content.WriteString(continuationIndent(src, seg.Start, parent))
		}
		first = false
		for i := 0; i < len(line); i++ {
			if line[i] != '`' {
				continue
			}
			j := i
			for j < len(line) && line[j] == '`' {
				j++
			}
			if j-i == opener {
				content.Write(line[:i])
				block.Advance(j)
				return &codeSpan{content: codeSpanContent(content.String()), markup: strings.Repeat("`", opener)}
			}
			i = j - 1
		}
		content.Write(line)
		block.AdvanceLine()
	}
}

// codeSpanContent applies markdown-it's normalization of code span content.
func codeSpanContent(s string) string {
	s = strings.ReplaceAll(s, "\n", " ")
	// As CommonMark says, content of only spaces keeps them all.
	if len(s) >= 3 && s[0] == ' ' && s[len(s)-1] == ' ' && strings.Trim(s, " ") != "" {
		return s[1 : len(s)-1]
	}
	return s
}

// continuationIndent returns the whitespace goldmark stripped from the start
// of a continuation line, less the enclosing list item's content offset,
// which markdown-it strips as block indentation.
func continuationIndent(src []byte, start int, parent gast.Node) string {
	return indentBefore(src, start, start, parent)
}

// lineIndent returns the indentation around a line segment's start, which
// goldmark may or may not have stripped, less the list item offset.
func lineIndent(src []byte, start int, parent gast.Node) string {
	e := start
	for e < len(src) && (src[e] == ' ' || src[e] == '\t') {
		e++
	}
	return indentBefore(src, start, e, parent)
}

func indentBefore(src []byte, start, end int, parent gast.Node) string {
	b := start
	for b > 0 && (src[b-1] == ' ' || src[b-1] == '\t') {
		b--
	}
	ws := string(src[b:end])
	for n := parent; n != nil; n = n.Parent() {
		if item, ok := n.(*gast.ListItem); ok {
			cut := item.Offset
			if cut > len(ws) {
				cut = len(ws)
			}
			ws = ws[cut:]
			break
		}
	}
	return ws
}

// containerIndentWidth returns how many columns the line holding pos is
// indented past its containers' markers and indentation, expanding tabs
// from the start of the line as markdown-it does.
func containerIndentWidth(src []byte, pos int, parent gast.Node) int {
	b := bytes.LastIndexByte(src[:pos], '\n') + 1
	e := bytes.IndexByte(src[pos:], '\n')
	if e < 0 {
		e = len(src)
	} else {
		e += pos
	}
	rest, col, ok := stripContainersAt(string(src[b:e]), parent)
	if !ok {
		// A lazy continuation line has no container prefixes to strip.
		return indentWidth(lineIndent(src, pos, parent))
	}
	start := col
	for i := 0; i < len(rest); i++ {
		switch rest[i] {
		case ' ':
			col++
		case '\t':
			col += 4 - col%4
		default:
			return col - start
		}
	}
	return col - start
}

// markdown-it's reference rule rejects definitions indented 4+ columns, and
// with indented code disabled such lines start a paragraph instead.
type linkReferenceTransformer struct{}

func (linkReferenceTransformer) Transform(node *gast.Paragraph, reader text.Reader, pc parser.Context) {
	lines := node.Lines()
	if lines.Len() > 0 {
		first := lines.At(0)
		if containerIndentWidth(reader.Source(), first.Start, node.Parent()) > 3 {
			return
		}
	}
	parent := node.Parent()
	prev := node.PreviousSibling()
	original := append([]text.Segment(nil), lines.Sliced(0, lines.Len())...)
	collected := &referenceCollector{Context: pc}
	parser.LinkReferenceParagraphTransformer.Transform(node, reader, collected)

	// goldmark inserts a definition node before the paragraph for each
	// reference it parses, in order.
	defs := make([]gast.Node, 0, len(collected.refs))
	d := parent.FirstChild()
	if prev != nil {
		d = prev.NextSibling()
	}
	for ; d != nil && len(defs) < len(collected.refs); d = d.NextSibling() {
		if _, ok := d.(*gast.LinkReferenceDefinition); ok {
			defs = append(defs, d)
		}
	}

	// markdown-it's reference rule fails at the first definition whose
	// destination validateLink refuses, and that line and the rest of the
	// paragraph stay paragraph text.
	keep, offset := len(collected.refs), 0
	for i, ref := range collected.refs {
		if !validateLink(normalizeLink(unescapeAll(string(ref.Destination())))) || i >= len(defs) {
			keep = i
			break
		}
		offset += defs[i].Lines().Len()
	}
	for _, ref := range collected.refs[:keep] {
		pc.AddReference(ref)
	}
	if keep == len(collected.refs) {
		return
	}
	for _, def := range defs[keep:] {
		parent.RemoveChild(parent, def)
	}
	node.SetLines(text.NewSegments())
	node.Lines().AppendAll(original[offset:])
	if keep > 0 {
		// The paragraph now starts on the line after a definition.
		node.SetBlankPreviousLines(false)
	}
	if node.Parent() == nil {
		var after gast.Node = prev
		if keep > 0 {
			after = defs[keep-1]
		}
		if after == nil {
			parent.InsertBefore(parent, parent.FirstChild(), node)
		} else {
			parent.InsertAfter(parent, after, node)
		}
	}
}

// referenceCollector records the references goldmark's transformer parses
// instead of registering them, so that those after an invalid one can be
// dropped.
type referenceCollector struct {
	parser.Context
	refs []parser.Reference
}

func (c *referenceCollector) AddReference(ref parser.Reference) {
	c.refs = append(c.refs, ref)
}

var alignRe = regexp.MustCompile(`^:?-+:?$`)

func escapedSplit(s string) []string {
	var result []string
	var current strings.Builder
	last, escaped := 0, false
	for pos := 0; pos < len(s); pos++ {
		if s[pos] == '|' {
			if !escaped {
				result = append(result, current.String()+s[last:pos])
				current.Reset()
				last = pos + 1
			} else {
				current.WriteString(s[last : pos-1])
				last = pos
			}
		}
		escaped = s[pos] == '\\'
	}
	return append(result, current.String()+s[last:])
}

var delimiterRowRe = regexp.MustCompile(`^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$`)

// tableBodyStart returns the index of the first body row of a table in the
// paragraph's lines, or 0 when the lines hold no table.
func tableBodyStart(src []byte, lines *text.Segments) int {
	for i := 1; i < lines.Len(); i++ {
		delim, header := lines.At(i), lines.At(i-1)
		if delimiterRowRe.Match(delim.Value(src)) && bytes.ContainsRune(header.Value(src), '|') {
			return i + 1
		}
	}
	return 0
}

func indentWidth(ws string) int {
	w := 0
	for _, ch := range ws {
		if ch == '\t' {
			w += 4 - w%4
		} else {
			w++
		}
	}
	return w
}

// linkParser rejects inline links and images whose destination markdown-it's
// validateLink refuses. markdown-it's link rule then fails, so the brackets
// and destination stay text, which goldmark does when its parser declines.
type linkParser struct{ parser.InlineParser }

func (p *linkParser) Parse(parent gast.Node, block text.Reader, pc parser.Context) gast.Node {
	line, seg := block.PeekLine()
	if len(line) == 0 || line[0] != ']' {
		return p.parse(parent, block, pc)
	}
	// markdown-it keeps an image's label source as its content, from the
	// label's `[` to this `]`.
	start, ok := openLabelStart(parent)
	n := p.parse(parent, block, pc)
	if img, isImage := n.(*gast.Image); isImage && ok {
		rec := pc.Get(recorderKey).(*lineRecorder)
		if rec.imageLabels == nil {
			rec.imageLabels = map[*gast.Image]string{}
		}
		rec.imageLabels[img] = blockText(parent, block.Source(), start, seg.Start)
	}
	return n
}

// indentPastContainers returns the whitespace before pos on its line past
// its containers' prefixes, with the columns left of a tab a container took
// part of as spaces, as markdown-it's getLines does. A lazy line has none.
func indentPastContainers(src []byte, pos int, block gast.Node) string {
	b := bytes.LastIndexByte(src[:pos], '\n') + 1
	rest, _, ok := stripContainersAt(string(src[b:pos]), block)
	if !ok || strings.Trim(rest, " \t") != "" {
		return ""
	}
	return rest
}

// blockText returns the source from start to stop of the block's lines,
// without the container prefixes between them, as markdown-it's inline
// content has it.
func blockText(block gast.Node, src []byte, start, stop int) string {
	var b strings.Builder
	lines := block.Lines()
	for i := 0; i < lines.Len(); i++ {
		seg := lines.At(i)
		if a, z := max(seg.Start, start), min(seg.Stop, stop); a < z {
			if a == seg.Start && i > 0 {
				// markdown-it keeps the indentation past the containers'.
				b.WriteString(indentPastContainers(src, seg.Start, block))
			}
			b.Write(src[a:z])
		}
	}
	return b.String()
}

// openLabelStart returns where the label a `]` closes starts, after its
// `[`: the last link label goldmark left open among parent's inlines,
// whose type goldmark doesn't export.
func openLabelStart(parent gast.Node) (int, bool) {
	for n := parent.LastChild(); n != nil; n = n.PreviousSibling() {
		if n.Kind().String() != "LinkLabelState" {
			continue
		}
		v := reflect.ValueOf(n)
		if v.Kind() != reflect.Pointer {
			return 0, false
		}
		seg, ok := v.Elem().FieldByName("Segment").Interface().(text.Segment)
		return seg.Stop, ok
	}
	return 0, false
}

func (p *linkParser) parse(parent gast.Node, block text.Reader, pc parser.Context) gast.Node {
	if line, _ := block.PeekLine(); len(line) > 1 && line[0] == ']' && line[1] == '(' {
		rest := line[2:]
		if isBlankBytes(rest) {
			// markdown-it skips a line break before the destination, which
			// is then on the next line of the paragraph.
			l, pos := block.Position()
			rest = append([]byte(nil), rest...)
			for isBlankBytes(rest) {
				block.AdvanceLine()
				next, _ := block.PeekLine()
				if next == nil {
					break
				}
				rest = append(rest, next...)
			}
			block.SetPosition(l, pos)
			if isBlankBytes(rest) {
				// With nothing after the parenthesis, markdown-it's link
				// rule fails before it tries a reference.
				return nil
			}
		}
		// markdown-it's inline link fails on a destination that is
		// unbalanced or nests more than 32 parentheses, which goldmark would
		// scan to the end of the paragraph for, and on one validateLink
		// refuses.
		if dest, ok := linkDestination(rest); !ok || !validateLink(normalizeLink(unescapeAll(dest))) {
			// Its link rule tries a reference instead, which goldmark does
			// when the label isn't followed by a parenthesis. Its image rule
			// fails outright, leaving `!` as text before any reference link,
			// where goldmark makes an image of the reference.
			_, seg := block.Position()
			return p.InlineParser.Parse(parent, &hiddenParenReader{Reader: block, at: seg.Start + 1}, pc)
		}
	}
	return p.InlineParser.Parse(parent, block, pc)
}

// hiddenParenReader reads as its Reader does, except that the parenthesis
// at source position at isn't there.
type hiddenParenReader struct {
	text.Reader
	at int
}

func (r *hiddenParenReader) Peek() byte {
	if _, seg := r.Position(); seg.Start == r.at {
		return 0
	}
	return r.Reader.Peek()
}

// CloseBlock forwards to goldmark's link parser, which turns unmatched
// brackets back into text.
func (p *linkParser) CloseBlock(parent gast.Node, block text.Reader, pc parser.Context) {
	if cb, ok := p.InlineParser.(parser.CloseBlocker); ok {
		cb.CloseBlock(parent, block, pc)
	}
}

func isBlankBytes(s []byte) bool {
	for _, c := range s {
		if c != ' ' && c != '\t' && c != '\n' && c != '\r' {
			return false
		}
	}
	return true
}

// linkDestination scans a destination as markdown-it's parseLinkDestination
// does, after the opening parenthesis and any whitespace.
func linkDestination(s []byte) (string, bool) {
	i := 0
	for i < len(s) && (s[i] == ' ' || s[i] == '\t' || s[i] == '\n' || s[i] == '\r') {
		i++
	}
	if i < len(s) && s[i] == '<' {
		for j := i + 1; j < len(s); j++ {
			switch s[j] {
			case '\n', '<':
				return "", false
			case '>':
				return string(s[i+1 : j]), true
			case '\\':
				j++
			}
		}
		return "", false
	}
	level, start := 0, i
	for ; i < len(s); i++ {
		c := s[i]
		if c == ' ' || c < 0x20 || c == 0x7F {
			break
		}
		if c == '\\' && i+1 < len(s) {
			i++
			continue
		}
		if c == '(' {
			level++
			if level > 32 {
				return "", false
			}
		}
		if c == ')' {
			if level == 0 {
				break
			}
			level--
		}
	}
	return string(s[start:i]), level == 0
}
