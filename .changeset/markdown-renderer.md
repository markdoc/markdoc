---
'@markdoc/markdoc': minor
---

Add `Markdoc.renderers.md`, which renders transformed content as Markdown (CommonMark with GFM tables and strikethrough), for example to serve docs to LLMs. Standard nodes render without configuration, and `handlers` convert custom components by their rendered name. `data` passes render-time values to handlers, and `onError` renders the rest of the document when a handler fails.
