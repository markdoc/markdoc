---
'@markdoc/markdoc': patch
---

Fix parsing of tags whose opening spans several lines and has content after `%}` on its last line. The content and the closing tag were dropped.
