package markdoc

// Ports of mdurl's parse and format (mdurl 2.1.0, lib/parse.mjs and
// lib/format.mjs) and of punycode.js's toASCII and toUnicode (2.3.1), which
// markdown-it's normalizeLink and normalizeLinkText use to recode link
// hostnames. JS strings are UTF-16, so lengths that JS measures in code
// units are measured with utf16Len, from grammar.go.

import (
	"errors"
	"strings"
	"unicode/utf8"

	"markdoc.dev/markdoc/internal/js"
)

// mdURL is mdurl's Url. Empty strings stand for null: format and
// markdown-it treat the two alike.
type mdURL struct {
	protocol, auth, port, hostname, hash, search, pathname string
	slashes                                                bool
}

// The characters that end a host, and those never allowed in one.
const (
	hostEndingChars = "/?#"
	nonHostChars    = "%/?;#'{}|\\^`<>\" \r\n\t"
	hostnameMaxLen  = 255
)

var slashedProtocol = map[string]bool{
	"http": true, "https": true, "ftp": true, "gopher": true, "file": true,
	"http:": true, "https:": true, "ftp:": true, "gopher:": true, "file:": true,
}

func isHostnamePartChar(c byte) bool {
	return c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '+' || c == '_' || c == '-'
}

// matchesHostnamePart is /^[+a-z0-9A-Z_-]{0,63}$/.
func matchesHostnamePart(s string) bool {
	if len(s) > 63 {
		return false
	}
	for i := 0; i < len(s); i++ {
		if !isHostnamePartChar(s[i]) {
			return false
		}
	}
	return true
}

// hostnamePartStart is /^([+a-z0-9A-Z_-]{0,63})(.*)$/, whose `.` doesn't
// match line terminators.
func hostnamePartStart(s string) (string, string, bool) {
	i := 0
	for i < len(s) && i < 63 && isHostnamePartChar(s[i]) {
		i++
	}
	if strings.ContainsAny(s[i:], "\n\r\u2028\u2029") {
		return "", "", false
	}
	return s[:i], s[i:], true
}

// protocolPrefix is /^([a-z0-9.+-]+:)/i.
func protocolPrefix(s string) string {
	for i := 0; i < len(s); i++ {
		c := s[i]
		if c == ':' && i > 0 {
			return s[:i+1]
		}
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '.' || c == '+' || c == '-') {
			return ""
		}
	}
	return ""
}

// mdurlParse is mdurl's parse(url, true), as markdown-it calls it: slashes
// always denote a host, so the simple-path fast path never applies.
func mdurlParse(url string) mdURL {
	var u mdURL
	rest := js.Trim(url)

	proto := protocolPrefix(rest)
	if proto != "" {
		u.protocol = proto
		rest = rest[len(proto):]
	}

	slashes := strings.HasPrefix(rest, "//")
	if slashes && proto != "javascript:" {
		rest = rest[2:]
		u.slashes = true
	}

	if proto != "javascript:" && (slashes || proto != "" && !slashedProtocol[proto]) {
		hostEnd := strings.IndexAny(rest, hostEndingChars)
		var atSign int
		if hostEnd == -1 {
			atSign = strings.LastIndexByte(rest, '@')
		} else {
			atSign = strings.LastIndexByte(rest[:min(hostEnd+1, len(rest))], '@')
		}
		if atSign != -1 {
			u.auth = rest[:atSign]
			rest = rest[atSign+1:]
		}

		hostEnd = strings.IndexAny(rest, nonHostChars)
		if hostEnd == -1 {
			hostEnd = len(rest)
		}
		if hostEnd > 0 && rest[hostEnd-1] == ':' {
			hostEnd--
		}
		host := rest[:hostEnd]
		rest = rest[hostEnd:]

		u.parseHost(host)

		ipv6 := len(u.hostname) >= 2 && u.hostname[0] == '[' && u.hostname[len(u.hostname)-1] == ']'
		if !ipv6 {
			parts := strings.Split(u.hostname, ".")
			for i, part := range parts {
				if part == "" || matchesHostnamePart(part) {
					continue
				}
				// Non-ASCII characters count as one 'x' per UTF-16 unit.
				var ascii strings.Builder
				for _, r := range part {
					switch {
					case r >= 0x10000:
						ascii.WriteString("xx")
					case r > 127:
						ascii.WriteByte('x')
					default:
						ascii.WriteRune(r)
					}
				}
				if matchesHostnamePart(ascii.String()) {
					continue
				}
				valid := append([]string{}, parts[:i]...)
				notHost := append([]string{}, parts[i+1:]...)
				if start, tail, ok := hostnamePartStart(part); ok {
					valid = append(valid, start)
					notHost = append([]string{tail}, notHost...)
				}
				if len(notHost) > 0 {
					rest = strings.Join(notHost, ".") + rest
				}
				u.hostname = strings.Join(valid, ".")
				break
			}
		}

		if utf16Len([]rune(u.hostname)) > hostnameMaxLen {
			u.hostname = ""
		}
		if ipv6 {
			u.hostname = u.hostname[1 : len(u.hostname)-1]
		}
	}

	if hash := strings.IndexByte(rest, '#'); hash != -1 {
		u.hash = rest[hash:]
		rest = rest[:hash]
	}
	if qm := strings.IndexByte(rest, '?'); qm != -1 {
		u.search = rest[qm:]
		rest = rest[:qm]
	}
	u.pathname = rest
	return u
}

// parseHost splits a trailing /:[0-9]*$/ port off host.
func (u *mdURL) parseHost(host string) {
	i := len(host)
	for i > 0 && host[i-1] >= '0' && host[i-1] <= '9' {
		i--
	}
	if i > 0 && host[i-1] == ':' {
		u.port = host[i:]
		host = host[:i-1]
	}
	u.hostname = host
}

// mdurlFormat is mdurl's format.
func mdurlFormat(u mdURL) string {
	var b strings.Builder
	b.WriteString(u.protocol)
	if u.slashes {
		b.WriteString("//")
	}
	if u.auth != "" {
		b.WriteString(u.auth + "@")
	}
	if strings.IndexByte(u.hostname, ':') != -1 {
		b.WriteString("[" + u.hostname + "]")
	} else {
		b.WriteString(u.hostname)
	}
	if u.port != "" {
		b.WriteString(":" + u.port)
	}
	b.WriteString(u.pathname)
	b.WriteString(u.search)
	b.WriteString(u.hash)
	return b.String()
}

// recodeHostname reports whether markdown-it punycodes the URL's hostname:
// only when there is one and the protocol is absent, http:, https: or
// mailto:. The protocol is compared as written, so HTTP: isn't recoded.
func recodeHostname(u mdURL) bool {
	if u.hostname == "" {
		return false
	}
	switch u.protocol {
	case "", "http:", "https:", "mailto:":
		return true
	}
	return false
}

// Punycode (RFC 3492) parameters.
const (
	punyBase        = 36
	punyTMin        = 1
	punyTMax        = 26
	punySkew        = 38
	punyDamp        = 700
	punyInitialBias = 72
	punyInitialN    = 128
	punyMaxInt      = 2147483647
)

var errPunycode = errors.New("punycode: invalid input")

// mapDomain applies fn to each label of a domain, after the part up to an
// `@`, splitting on the RFC 3490 separators. As in punycode.js, anything
// after a second `@` is dropped.
func mapDomain(domain string, fn func(string) (string, error)) (string, error) {
	prefix := ""
	if parts := strings.Split(domain, "@"); len(parts) > 1 {
		prefix = parts[0] + "@"
		domain = parts[1]
	}
	domain = strings.NewReplacer("\u3002", ".", "\uFF0E", ".", "\uFF61", ".").Replace(domain)
	labels := strings.Split(domain, ".")
	for i, l := range labels {
		out, err := fn(l)
		if err != nil {
			return "", err
		}
		labels[i] = out
	}
	return prefix + strings.Join(labels, "."), nil
}

func punyAdapt(delta, numPoints int, firstTime bool) int {
	k := 0
	if firstTime {
		delta /= punyDamp
	} else {
		delta >>= 1
	}
	delta += delta / numPoints
	for delta > (punyBase-punyTMin)*punyTMax>>1 {
		delta /= punyBase - punyTMin
		k += punyBase
	}
	return k + (punyBase-punyTMin+1)*delta/(delta+punySkew)
}

func punyThreshold(k, bias int) int {
	switch {
	case k <= bias:
		return punyTMin
	case k >= bias+punyTMax:
		return punyTMax
	}
	return k - bias
}

func punyDigit(d int) byte {
	if d < 26 {
		return byte('a' + d)
	}
	return byte('0' + d - 26)
}

// punycodeEncode is punycode.js's encode.
func punycodeEncode(input string) (string, error) {
	runes := []rune(input)
	var out []byte
	for _, r := range runes {
		if r < 0x80 {
			out = append(out, byte(r))
		}
	}
	basic := len(out)
	handled := basic
	if basic > 0 {
		out = append(out, '-')
	}
	n, delta, bias := punyInitialN, 0, punyInitialBias
	for handled < len(runes) {
		m := punyMaxInt
		for _, r := range runes {
			if int(r) >= n && int(r) < m {
				m = int(r)
			}
		}
		if m-n > (punyMaxInt-delta)/(handled+1) {
			return "", errPunycode
		}
		delta += (m - n) * (handled + 1)
		n = m
		for _, r := range runes {
			if int(r) < n {
				delta++
				if delta > punyMaxInt {
					return "", errPunycode
				}
			}
			if int(r) == n {
				q := delta
				for k := punyBase; ; k += punyBase {
					t := punyThreshold(k, bias)
					if q < t {
						break
					}
					out = append(out, punyDigit(t+(q-t)%(punyBase-t)))
					q = (q - t) / (punyBase - t)
				}
				out = append(out, punyDigit(q))
				bias = punyAdapt(delta, handled+1, handled == basic)
				delta = 0
				handled++
			}
		}
		delta++
		n++
	}
	return string(out), nil
}

// punycodeDecode is punycode.js's decode. It fails, where JS throws, on
// invalid input and on code points that aren't valid in a Go string:
// surrogates, which JS would keep as lone UTF-16 units, and values past
// U+10FFFF, on which String.fromCodePoint throws.
func punycodeDecode(input string) (string, error) {
	var out []rune
	basic := max(strings.LastIndexByte(input, '-'), 0)
	for j := 0; j < basic; j++ {
		if input[j] >= 0x80 {
			return "", errPunycode
		}
		out = append(out, rune(input[j]))
	}
	n, i, bias := punyInitialN, 0, punyInitialBias
	index := 0
	if basic > 0 {
		index = basic + 1
	}
	for index < len(input) {
		oldi, w := i, 1
		for k := punyBase; ; k += punyBase {
			if index >= len(input) {
				return "", errPunycode
			}
			c := input[index]
			index++
			digit := punyBase
			switch {
			case c >= '0' && c <= '9':
				digit = int(c-'0') + 26
			case c >= 'A' && c <= 'Z':
				digit = int(c - 'A')
			case c >= 'a' && c <= 'z':
				digit = int(c - 'a')
			}
			if digit >= punyBase || digit > (punyMaxInt-i)/w {
				return "", errPunycode
			}
			i += digit * w
			t := punyThreshold(k, bias)
			if digit < t {
				break
			}
			if w > punyMaxInt/(punyBase-t) {
				return "", errPunycode
			}
			w *= punyBase - t
		}
		count := len(out) + 1
		bias = punyAdapt(i-oldi, count, oldi == 0)
		if i/count > punyMaxInt-n {
			return "", errPunycode
		}
		n += i / count
		i %= count
		out = append(out, 0)
		copy(out[i+1:], out[i:])
		out[i] = rune(n)
		i++
	}
	for _, r := range out {
		if !utf8.ValidRune(r) {
			return "", errPunycode
		}
	}
	return string(out), nil
}

// punycodeToASCII is punycode.js's toASCII.
func punycodeToASCII(domain string) (string, error) {
	return mapDomain(domain, func(label string) (string, error) {
		for i := 0; i < len(label); i++ {
			if label[i] >= 0x80 {
				encoded, err := punycodeEncode(label)
				return "xn--" + encoded, err
			}
		}
		return label, nil
	})
}

// punycodeToUnicode is punycode.js's toUnicode.
func punycodeToUnicode(domain string) (string, error) {
	return mapDomain(domain, func(label string) (string, error) {
		if strings.HasPrefix(label, "xn--") {
			return punycodeDecode(strings.ToLower(label[4:]))
		}
		return label, nil
	})
}
