---
'@markdoc/cli': minor
---

Add `markdoc schema`, which prints the tags, nodes, functions, variables, and partials that content can use: Markdoc's built-ins merged with the project's schema, each marked with its source. Tags and nodes list their rendered component, allowed children, and attributes with their type, default, allowed values, and error level. Use `--json` for structured output, or the `schema` tool from `markdoc --mcp`.
