---
'@markdoc/markdoc': patch
---

Use the plain text of an image's Markdown description for the `alt` attribute instead of the raw Markdown label. Emphasis markers, code spans, links, and nested images no longer appear in `alt`, and HTML entities in the description are decoded before the HTML renderer escapes them.
