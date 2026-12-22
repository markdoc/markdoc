---
'@markdoc/markdoc': patch
---

Fix `format` breaking inline code that contains backticks. It always used a single backtick as the delimiter, which cut the code short or turned it into a code fence. It now picks a delimiter that does not appear in the code.
