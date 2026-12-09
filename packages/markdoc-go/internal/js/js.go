// Package js implements the JS value semantics that Markdoc's results
// depend on, shared by package markdoc and its renderers: String(value),
// Number.prototype.toString, truthiness and whitespace.
package js

import (
	"math"
	"reflect"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Undefined is the type of JS undefined, which package markdoc exports as
// UndefinedType.
type Undefined struct{}

// MarshalJSON encodes Undefined as JSON.stringify does inside arrays.
func (Undefined) MarshalJSON() ([]byte, error) { return []byte("null"), nil }

func (Undefined) String() string { return "undefined" }

func IsASCIILetter(c byte) bool { return c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' }

func IsUndefined(v any) bool { _, ok := v.(Undefined); return ok }

// IsNullish reports whether v is null or undefined.
func IsNullish(v any) bool { return v == nil || IsUndefined(v) }

// Primitive returns v as the JS primitive it stands for when its type is a
// Go type with a bool, string or number kind, such as `type Status string`
// or *bool, and v unchanged otherwise. JS has a single type of each, so a
// named type's values must behave like its underlying type's.
func Primitive(v any) any {
	switch v.(type) {
	case nil, Undefined, string, bool, float64, int, int64:
		return v
	}
	rv := reflect.ValueOf(v)
	for rv.Kind() == reflect.Pointer {
		if rv.IsNil() {
			if k := rv.Type().Elem().Kind(); isPrimitiveKind(k) {
				return nil
			}
			return v
		}
		if !isPrimitiveKind(rv.Elem().Kind()) {
			return v
		}
		rv = rv.Elem()
	}
	switch rv.Kind() {
	case reflect.Bool:
		return rv.Bool()
	case reflect.String:
		return rv.String()
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		return float64(rv.Int())
	case reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64, reflect.Uintptr:
		return float64(rv.Uint())
	case reflect.Float32:
		// Formatting float32's own shortest digits, as 0.1 rather than
		// 0.10000000149011612.
		f, _ := strconv.ParseFloat(strconv.FormatFloat(rv.Float(), 'g', -1, 32), 64)
		return f
	case reflect.Float64:
		return rv.Float()
	}
	return v
}

func isPrimitiveKind(k reflect.Kind) bool {
	switch k {
	case reflect.Bool, reflect.String, reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64,
		reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64, reflect.Uintptr,
		reflect.Float32, reflect.Float64:
		return true
	}
	return false
}

// Truthy follows JS truthiness.
func Truthy(v any) bool {
	switch v := Primitive(v).(type) {
	case nil, Undefined:
		return false
	case bool:
		return v
	case string:
		return v != ""
	}
	if f, ok := ToNumber(v); ok {
		return f != 0 && !math.IsNaN(f)
	}
	return true
}

// ToNumber returns the value of a Go number as a float64.
func ToNumber(v any) (float64, bool) {
	switch v := v.(type) {
	case float64:
		return v, true
	case int:
		return float64(v), true
	case int64:
		return float64(v), true
	case string, bool, nil, Undefined:
		return 0, false
	}
	if f, ok := Primitive(v).(float64); ok {
		return f, true
	}
	return 0, false
}

// FormatNumber formats a number as JS Number.prototype.toString does.
func FormatNumber(f float64) string {
	switch {
	case math.IsNaN(f):
		return "NaN"
	case math.IsInf(f, 1):
		return "Infinity"
	case math.IsInf(f, -1):
		return "-Infinity"
	case f == 0:
		return "0"
	case f < 0:
		return "-" + FormatNumber(-f)
	}
	// The shortest digits that round-trip, as in ECMAScript Number::toString.
	s := strconv.FormatFloat(f, 'e', -1, 64)
	mantissa, exp, _ := strings.Cut(s, "e")
	digits := strings.Replace(mantissa, ".", "", 1)
	e, _ := strconv.Atoi(exp)
	k, n := len(digits), e+1
	switch {
	case k <= n && n <= 21:
		return digits + strings.Repeat("0", n-k)
	case 0 < n && n <= 21:
		return digits[:n] + "." + digits[n:]
	case -6 < n && n <= 0:
		return "0." + strings.Repeat("0", -n) + digits
	}
	sign := "+"
	if n-1 < 0 {
		sign = "-"
	}
	exponent := "e" + sign + strconv.Itoa(abs(n-1))
	if k == 1 {
		return digits + exponent
	}
	return digits[:1] + "." + digits[1:] + exponent
}

func abs(n int) int {
	if n < 0 {
		return -n
	}
	return n
}

// ToString converts a value to a string as JS String(value) does.
func ToString(v any) string { return toString(v, nil) }

// toString is ToString. seen holds the arrays being joined, which an array
// that contains itself joins as "", as JS's Array.prototype.join does.
func toString(v any, seen []any) string {
	switch v := Primitive(v).(type) {
	case nil:
		return "null"
	case Undefined:
		return "undefined"
	case string:
		return v
	case bool:
		return strconv.FormatBool(v)
	case []any:
		for _, s := range seen {
			if sameSlice(s, v) {
				return ""
			}
		}
		seen = append(seen, v)
		parts := make([]string, len(v))
		for i, x := range v {
			if !IsNullish(x) {
				parts[i] = toString(x, seen)
			}
		}
		return strings.Join(parts, ",")
	}
	if f, ok := ToNumber(v); ok {
		return FormatNumber(f)
	}
	if items, ok := SliceItems(v); ok {
		for _, s := range seen {
			if sameSlice(s, v) {
				return ""
			}
		}
		parts := make([]string, len(items))
		for i, x := range items {
			if !IsNullish(x) {
				parts[i] = toString(x, append(seen, v))
			}
		}
		return strings.Join(parts, ",")
	}
	return "[object Object]"
}

// sameSlice reports whether a and b are the same non-empty Go slice.
func sameSlice(a, b any) bool {
	ra, rb := reflect.ValueOf(a), reflect.ValueOf(b)
	return ra.Kind() == reflect.Slice && rb.Kind() == reflect.Slice && ra.Type() == rb.Type() &&
		ra.Len() > 0 && ra.Len() == rb.Len() && ra.Pointer() == rb.Pointer()
}

// SliceItems returns the elements of any Go slice or array other than []any
// and []byte, which JS would see as an array.
func SliceItems(v any) ([]any, bool) {
	rv := reflect.ValueOf(v)
	if !rv.IsValid() || (rv.Kind() != reflect.Slice && rv.Kind() != reflect.Array) {
		return nil, false
	}
	if rv.Type().Elem().Kind() == reflect.Uint8 {
		return nil, false
	}
	items := make([]any, rv.Len())
	for i := range items {
		items[i] = rv.Index(i).Interface()
	}
	return items, true
}

// AsArray returns v's elements if JS would see v as an array.
func AsArray(v any) ([]any, bool) {
	if a, ok := v.([]any); ok {
		return a, true
	}
	return SliceItems(v)
}

// Trim trims JS whitespace (String.prototype.trim).
func Trim(s string) string {
	return strings.TrimFunc(s, IsWhitespace)
}

func IsWhitespace(r rune) bool {
	switch r {
	case '\t', '\n', '\v', '\f', '\r', ' ', 0xA0, 0x1680, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF:
		return true
	}
	return r >= 0x2000 && r <= 0x200A
}

// ToLowerCase lowercases s as JS's String.prototype.toLowerCase does, with
// Unicode's full case mappings, where Go's strings.ToLower uses the simple
// ones: İ becomes i followed by U+0307 rather than i, and Σ at the end of a
// word becomes ς.
func ToLowerCase(s string) string {
	ascii := true
	for i := 0; i < len(s); i++ {
		if s[i] >= utf8.RuneSelf {
			ascii = false
			break
		}
	}
	if ascii {
		return strings.ToLower(s)
	}
	rs := []rune(s)
	var b strings.Builder
	for i, r := range rs {
		switch r {
		case 0x130:
			b.WriteString("i̇")
		case 0x3A3:
			if finalSigma(rs, i) {
				b.WriteRune(0x3C2)
			} else {
				b.WriteRune(0x3C3)
			}
		default:
			b.WriteRune(unicode.ToLower(r))
		}
	}
	return b.String()
}

// finalSigma is Unicode's Final_Sigma condition for the Σ at rs[i]: a cased
// letter before it and none after it, skipping case-ignorable characters.
func finalSigma(rs []rune, i int) bool {
	before := false
	for j := i - 1; j >= 0; j-- {
		if caseIgnorable(rs[j]) {
			continue
		}
		before = cased(rs[j])
		break
	}
	if !before {
		return false
	}
	for j := i + 1; j < len(rs); j++ {
		if caseIgnorable(rs[j]) {
			continue
		}
		return !cased(rs[j])
	}
	return true
}

func cased(r rune) bool {
	return unicode.IsUpper(r) || unicode.IsLower(r) || unicode.IsTitle(r) ||
		unicode.Is(unicode.Other_Lowercase, r) || unicode.Is(unicode.Other_Uppercase, r)
}

func caseIgnorable(r rune) bool {
	switch r {
	case '\'', '.', ':', '^', '`', 0xAD, 0xB7, 0x2018, 0x2019, 0x2024, 0x2027:
		return true
	}
	return unicode.In(r, unicode.Mn, unicode.Me, unicode.Cf, unicode.Lm, unicode.Sk)
}
