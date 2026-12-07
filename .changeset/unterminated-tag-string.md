---
'@markdoc/markdoc': patch
---

Report a `parse-error` for tags with an unterminated string attribute, such as `{% quote content="test /%}`. These tags were previously treated as plain text without an error. A `{%` with no closing `%}` later in the content is still treated as text.
