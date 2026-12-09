package markdoc

// A goldmark block parser porting markdown-it's `table` rule, which runs
// before every other block rule, ends at the first line another block rule
// would take, and accepts any other non-empty line as a row.

import (
	"bytes"
	"strings"
	"unicode/utf8"

	gast "github.com/yuin/goldmark/ast"
	east "github.com/yuin/goldmark/extension/ast"
	"github.com/yuin/goldmark/parser"
	"github.com/yuin/goldmark/text"
	"github.com/yuin/goldmark/util"
	"markdoc.dev/markdoc/internal/js"
)

var tableStateKey = parser.NewContextKey()

type tableState struct {
	delimiterDone bool
	aligns        []east.Alignment
}

type tableParser struct{}

// Trigger returns every byte, so the parser runs first on any line.
func (p *tableParser) Trigger() []byte {
	b := make([]byte, 0, 255)
	for i := 1; i < 256; i++ {
		if i != '\n' {
			b = append(b, byte(i))
		}
	}
	return b
}

func tableStates(pc parser.Context) map[gast.Node]*tableState {
	m, _ := pc.Get(tableStateKey).(map[gast.Node]*tableState)
	if m == nil {
		m = map[gast.Node]*tableState{}
		pc.Set(tableStateKey, m)
	}
	return m
}

func (p *tableParser) Open(parent gast.Node, reader text.Reader, pc parser.Context) (gast.Node, parser.State) {
	if pc.BlockOffset() < 0 || pc.BlockIndent() >= 4 {
		return nil, parser.NoChildren
	}
	// Trigger runs the parser where goldmark opens a list's next item, and
	// a list's children must be items.
	if _, ok := parent.(*gast.List); ok {
		return nil, parser.NoChildren
	}
	// A lazy continuation line cannot start a table: markdown-it checks the
	// delimiter row against the container's indentation. A line that starts
	// a list item isn't one, as markdown-it's list rule ends the paragraph
	// and its containers, though goldmark hasn't closed them yet.
	if last := pc.LastOpenedBlock().Node; gast.IsParagraph(last) && last.Parent() != parent && !startsListItem(reader, pc) {
		return nil, parser.NoChildren
	}
	src := reader.Source()
	line, seg := reader.PeekLine()
	header := strings.TrimRight(string(line), "\n")
	delim, ok := nextContainerLine(src, seg.Start, parent)
	if !ok {
		return nil, parser.NoChildren
	}
	aligns, ok := markdownItTable(header, delim)
	if !ok {
		return nil, parser.NoChildren
	}
	table := east.NewTable()
	table.Alignments = aligns
	row := east.NewTableRow(aligns)
	// seg.Start is past any padding, which the line starts with as spaces.
	for i, cell := range tableCells(header, seg.Start-seg.Padding, len(aligns)) {
		row.AppendChild(row, newCell(cell, aligns[i]))
	}
	table.AppendChild(table, east.NewTableHeader(row))
	tableStates(pc)[table] = &tableState{aligns: aligns}
	return table, parser.NoChildren
}

// startsListItem reports whether the line, after the block offset, starts
// with a bullet or ordered list marker.
func startsListItem(reader text.Reader, pc parser.Context) bool {
	line, _ := reader.PeekLine()
	pos := pc.BlockOffset()
	if pos < 0 || pos >= len(line) {
		return false
	}
	i := pos
	switch line[i] {
	case '-', '+', '*':
		i++
	default:
		for i < len(line) && i-pos < 9 && line[i] >= '0' && line[i] <= '9' {
			i++
		}
		if i == pos || i >= len(line) || (line[i] != '.' && line[i] != ')') {
			return false
		}
		i++
	}
	return i == len(line) || line[i] == ' ' || line[i] == '\t' || line[i] == '\n' || line[i] == '\r'
}

func (p *tableParser) Continue(node gast.Node, reader text.Reader, pc parser.Context) parser.State {
	st := tableStates(pc)[node]
	if !st.delimiterDone {
		st.delimiterDone = true
		return parser.Continue | parser.NoChildren
	}
	line, seg := reader.PeekLine()
	if line == nil {
		return parser.Close
	}
	w, pos := util.IndentWidth(line, reader.LineOffset())
	rest := strings.TrimRight(string(line[pos:]), "\n")
	if strings.TrimSpace(rest) == "" || w >= 4 || terminatesTable(blockSourceFor(reader, pc).src, seg.Start-seg.Padding+pos, rest) {
		return parser.Close
	}
	row := east.NewTableRow(st.aligns)
	for i, cell := range tableCells(strings.TrimRight(string(line), "\n"), seg.Start-seg.Padding, len(st.aligns)) {
		row.AppendChild(row, newCell(cell, st.aligns[i]))
	}
	node.AppendChild(node, row)
	return parser.Continue | parser.NoChildren
}

func (p *tableParser) Close(gast.Node, text.Reader, parser.Context) {}
func (p *tableParser) CanInterruptParagraph() bool                  { return true }
func (p *tableParser) CanAcceptIndentedLine() bool                  { return false }

func newCell(seg *text.Segment, align east.Alignment) *east.TableCell {
	cell := east.NewTableCell()
	cell.Alignment = align
	if seg != nil {
		cell.Lines().Append(*seg)
	}
	return cell
}

// tableCells splits a row as markdown-it's escapedSplit does, dropping empty
// edge cells and padding or truncating to the column count. Escaped pipes
// keep their backslash, which the inline escape rule then removes.
func tableCells(line string, base, count int) []*text.Segment {
	start, end := trimSpan(line, 0, len(line))
	type span struct{ a, b int }
	var spans []span
	last, escaped := start, false
	for pos := start; pos < end; pos++ {
		if line[pos] == '|' && !escaped {
			spans = append(spans, span{last, pos})
			last = pos + 1
		}
		escaped = line[pos] == '\\'
	}
	spans = append(spans, span{last, end})
	if len(spans) > 0 && spans[0].a == spans[0].b {
		spans = spans[1:]
	}
	if len(spans) > 0 && spans[len(spans)-1].a == spans[len(spans)-1].b {
		spans = spans[:len(spans)-1]
	}
	cells := make([]*text.Segment, count)
	for i := 0; i < count && i < len(spans); i++ {
		a, b := trimSpan(line, spans[i].a, spans[i].b)
		if a < b {
			s := text.NewSegment(base+a, base+b)
			cells[i] = &s
		}
	}
	return cells
}

// trimSpan narrows line[a:b] past leading and trailing whitespace as JS's
// String.prototype.trim does, decoding whole characters: a byte such as
// 0xA0 can be part of one, as in à.
func trimSpan(line string, a, b int) (int, int) {
	for a < b {
		r, n := utf8.DecodeRuneInString(line[a:b])
		if !js.IsWhitespace(r) {
			break
		}
		a += n
	}
	for b > a {
		r, n := utf8.DecodeLastRuneInString(line[a:b])
		if !js.IsWhitespace(r) {
			break
		}
		b -= n
	}
	return a, b
}

// markdownItTable applies markdown-it's checks to a header and delimiter
// row, returning the column alignments.
func markdownItTable(header, delim string) ([]east.Alignment, bool) {
	d := strings.TrimLeft(delim, " \t")
	if indentWidth(delim[:len(delim)-len(d)]) >= 4 {
		return nil, false
	}
	isSpace := func(b byte) bool { return b == ' ' || b == '\t' }
	if len(d) < 2 || !strings.ContainsRune("|-:", rune(d[0])) {
		return nil, false
	}
	if !strings.ContainsRune("|-:", rune(d[1])) && !isSpace(d[1]) || d[0] == '-' && isSpace(d[1]) {
		return nil, false
	}
	for i := 2; i < len(d); i++ {
		if !strings.ContainsRune("|-:", rune(d[i])) && !isSpace(d[i]) {
			return nil, false
		}
	}
	columns := strings.Split(js.Trim(d), "|")
	var aligns []east.Alignment
	for i, c := range columns {
		c = js.Trim(c)
		if c == "" {
			if i == 0 || i == len(columns)-1 {
				continue
			}
			return nil, false
		}
		if !alignRe.MatchString(c) {
			return nil, false
		}
		switch {
		case c[0] == ':' && c[len(c)-1] == ':':
			aligns = append(aligns, east.AlignCenter)
		case c[0] == ':':
			aligns = append(aligns, east.AlignLeft)
		case c[len(c)-1] == ':':
			aligns = append(aligns, east.AlignRight)
		default:
			aligns = append(aligns, east.AlignNone)
		}
	}
	h := js.Trim(header)
	if !strings.Contains(h, "|") {
		return nil, false
	}
	cells := escapedSplit(h)
	if len(cells) > 0 && cells[0] == "" {
		cells = cells[1:]
	}
	if len(cells) > 0 && cells[len(cells)-1] == "" {
		cells = cells[:len(cells)-1]
	}
	if len(cells) == 0 || len(cells) != len(aligns) {
		return nil, false
	}
	return aligns, true
}

// nextContainerLine returns the line after the one at offset, with its
// container prefixes removed.
func nextContainerLine(src []byte, offset int, parent gast.Node) (string, bool) {
	// Search the bytes and convert only the line: converting the rest of
	// the document for each table made parsing quadratic.
	i := bytes.IndexByte(src[offset:], '\n')
	if i < 0 {
		return "", false
	}
	next := src[offset+i+1:]
	if j := bytes.IndexByte(next, '\n'); j >= 0 {
		next = next[:j]
	}
	return stripContainers(string(next), parent)
}

// stripContainers removes the markers of enclosing blockquotes and the
// indentation of enclosing list items from a raw line, approximating
// markdown-it's per-line block offsets.
func stripContainers(next string, parent gast.Node) (string, bool) {
	rest, _, ok := stripContainersAt(next, parent)
	return rest, ok
}

// stripContainersAt is stripContainers, which also returns the column the
// rest of the line starts at.
func stripContainersAt(next string, parent gast.Node) (string, int, bool) {
	var containers []gast.Node
	for n := parent; n != nil; n = n.Parent() {
		containers = append([]gast.Node{n}, containers...)
	}
	col := 0
	for _, n := range containers {
		switch n := n.(type) {
		case *gast.Blockquote:
			t, c := skipColumns(next, col, 3)
			if !strings.HasPrefix(t, ">") {
				return "", 0, false
			}
			col = c + 1
			// The space after the marker is optional, and only one column
			// of a tab.
			next = t[1:]
			if strings.HasPrefix(next, " ") || strings.HasPrefix(next, "\t") {
				next, col = skipColumns(next, col, 1)
			}
		case *gast.ListItem:
			t, c := skipColumns(next, col, n.Offset)
			if c-col < n.Offset && strings.TrimSpace(t) != "" {
				return "", 0, false
			}
			next, col = t, c
		}
	}
	return next, col, true
}

// skipColumns removes up to max columns of leading spaces and tabs from s,
// which starts at column col, expanding tabs to the next multiple of 4. A
// tab that spans past max leaves its remaining columns as spaces. It
// returns the rest and its column.
func skipColumns(s string, col, max int) (string, int) {
	end := col + max
	for i := 0; i < len(s); i++ {
		switch s[i] {
		case ' ':
			if col+1 > end {
				return s[i:], col
			}
			col++
		case '\t':
			next := col + 4 - col%4
			if next > end {
				return strings.Repeat(" ", next-end) + s[i+1:], end
			}
			col = next
		default:
			return s[i:], col
		}
	}
	return "", col
}

// terminatesTable reports whether a block rule with markdown-it's
// `blockquote` alt would start at this line, ending the table.
func terminatesTable(src string, start int, line string) bool {
	switch {
	case strings.HasPrefix(line, ">"):
		return true
	case strings.HasPrefix(line, "```"):
		i := strings.IndexFunc(line, func(r rune) bool { return r != '`' })
		return i < 0 || !strings.Contains(line[i:], "`")
	case strings.HasPrefix(line, "~~~"):
		return true
	case strings.HasPrefix(line, "{%"):
		_, ok := blockTagEnd(src, start)
		return ok
	}
	if isThematicBreak(line) || isListMarker(line) {
		return true
	}
	h := strings.TrimLeft(line, "#")
	if n := len(line) - len(h); n >= 1 && n <= 6 && (h == "" || h[0] == ' ' || h[0] == '\t') {
		return true
	}
	return false
}

func isThematicBreak(line string) bool {
	if line == "" || !strings.ContainsRune("*-_", rune(line[0])) {
		return false
	}
	count := 0
	for i := 0; i < len(line); i++ {
		switch line[i] {
		case line[0]:
			count++
		case ' ', '\t':
		default:
			return false
		}
	}
	return count >= 3
}

func isListMarker(line string) bool {
	after := func(rest string) bool { return rest == "" || rest[0] == ' ' || rest[0] == '\t' }
	if line != "" && strings.ContainsRune("*+-", rune(line[0])) {
		return after(line[1:])
	}
	i := 0
	for i < len(line) && i < 10 && line[i] >= '0' && line[i] <= '9' {
		i++
	}
	if i == 0 || i > 9 || i >= len(line) || (line[i] != '.' && line[i] != ')') {
		return false
	}
	return after(line[i+1:])
}
