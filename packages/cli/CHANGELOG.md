# @markdoc/cli

## 0.1.0

### Minor Changes

- 5e1debe: Add `@markdoc/cli`, a `markdoc` command for validating content. `markdoc check [paths...]` loads the schema from `./markdoc` the way `@markdoc/next.js` does, including the components your tags import, validates each `.md` and `.mdoc` file, and prints each diagnostic with its file, line, level, and error ID. It exits with status 1 when a diagnostic is at level `error` or `critical`. Use `--json` for structured output, `--schema-path` for another schema directory, and `markdoc --mcp` to run the check from a coding agent.

### Patch Changes

- Updated dependencies [89aa830]
- Updated dependencies [24ddafb]
- Updated dependencies [b5cc112]
- Updated dependencies [635fb76]
- Updated dependencies [0c1fe30]
- Updated dependencies [8a27c52]
- Updated dependencies [9a9826c]
  - @markdoc/markdoc@0.6.0
