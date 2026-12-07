---
'@markdoc/next.js': patch
---

Answer Markdown requests for URLs without a page with a Markdown 404 instead of a plain-text `Not Found`. The response keeps the 404 status, uses `Content-Type: text/markdown`, and links to the home page. To write your own, put Markdown in `app/markdoc/[[...path]]/route.md`; the plugin serves its content for those URLs.
