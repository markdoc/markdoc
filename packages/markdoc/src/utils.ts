import Function from './ast/function';
import Variable from './ast/variable';
import { parse, SyntaxError } from './grammar/tag';

import type { Token } from './types';

enum STATES {
  normal,
  string,
  escape,
}

export const OPEN = '{%';
export const CLOSE = '%}';

export const IDENTIFIER_REGEX = /^[a-zA-Z0-9_-]+$/;

export function isIdentifier(s: any): s is string {
  return typeof s === 'string' && IDENTIFIER_REGEX.test(s);
}

export function isPromise(a: any): a is Promise<any> {
  return a && typeof a === 'object' && typeof a.then === 'function';
}

export const UNTERMINATED_STRING_ERROR = 'Unterminated string in tag attribute';

export function findTagEnd(content: string, start = 0) {
  let state = STATES.normal;
  for (let pos = start; pos < content.length; pos++) {
    const char = content[pos];

    switch (state) {
      case STATES.string:
        switch (char) {
          case '"':
            state = STATES.normal;
            break;
          case '\\':
            state = STATES.escape;
            break;
        }
        break;
      case STATES.escape:
        state = STATES.string;
        break;
      case STATES.normal:
        if (char === '"') state = STATES.string;
        else if (content.startsWith(CLOSE, pos)) return pos;
    }
  }

  return null;
}

export function containsMarkdocTagInUrl(
  content: string,
  allowedProtocols: string[],
) {
  for (let pos = 0; pos < content.length; pos++) {
    if (!content.startsWith(OPEN, pos)) continue;

    const end = findTagEnd(content, pos);
    if (end === null) {
      // If we cannot find the closing tag, we skip over it
      pos += OPEN.length - 1;
      continue;
    }

    // Locate the start of the content from the tag start (stop tracing the starting position when it hits the first whitespace)
    let start = pos;
    while (start > 0 && !/\s/.test(content[start - 1])) start--;

    // Check if the content contains the URL.
    for (const protocol of allowedProtocols) {
      if (content.slice(start, pos).includes(`${protocol}://`)) {
        return true;
      }
    }
    return false;
  }

  return false;
}

function parseTag(content: string, line: number, contentStart: number) {
  try {
    return parse(content, { Variable, Function });
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    const {
      message,
      location: { start, end },
    } = error as SyntaxError;
    const location = {
      start: { line, character: start.offset + contentStart },
      end: { line: line + 1, character: end.offset + contentStart },
    };

    return { type: 'error', meta: { error: { message, location } } };
  }
}

export function parseTags(content: string, firstLine = 0): Token[] {
  let line = firstLine + 1;
  const output = [];
  let start = 0;

  for (let pos = 0; pos < content.length; pos++) {
    if (content[pos] === '\n') {
      line++;
      continue;
    }

    if (!content.startsWith(OPEN, pos)) continue;

    const end = findTagEnd(content, pos);

    if (end == null) {
      // `findTagEnd` only fails to find a closing delimiter that exists
      // later in the content when a string attribute is never closed, e.g.
      // `{% foo bar="baz %}`. Report that as an error instead of silently
      // treating the tag as text. With no closing delimiter at all, `{%` is
      // not a Markdoc tag, so skip over it.
      const close = content.indexOf(CLOSE, pos + OPEN.length);
      if (close === -1) {
        pos = pos + OPEN.length;
        continue;
      }

      const tagEnd = close + CLOSE.length;
      const text = content.slice(pos, tagEnd);
      const lineStart = content.lastIndexOf('\n', pos);
      const lastNewline = text.lastIndexOf('\n');
      const newlines = text.split('\n').length - 1;
      const startCharacter = pos - lineStart;
      const endCharacter =
        lastNewline === -1
          ? startCharacter + text.length
          : text.length - lastNewline;

      output.push({
        type: 'text',
        start,
        end: pos - 1,
        content: content.slice(start, pos),
      });

      output.push({
        type: 'error',
        map: [line, line + newlines + 1],
        position: {
          start: startCharacter,
          end: startCharacter + text.length,
        },
        start: pos,
        end: tagEnd - 1,
        info: text,
        meta: {
          error: {
            message: UNTERMINATED_STRING_ERROR,
            location: {
              start: { line, character: startCharacter },
              end: { line: line + newlines, character: endCharacter },
            },
          },
        },
      });

      // Account for newlines inside the skipped text so later tokens keep
      // accurate line numbers
      line += newlines;
      start = tagEnd;
      pos = start - 1;
      continue;
    }

    const text = content.slice(pos, end + CLOSE.length);
    const inner = content.slice(pos + OPEN.length, end);
    const lineStart = content.lastIndexOf('\n', pos);
    const lineEnd = content.indexOf('\n', end);
    const lineContent = content.slice(lineStart, lineEnd);
    const tag = parseTag(inner.trim(), line, pos - lineStart);

    // Throw away excess whitespace introduced by block-level tags
    const precedingTextEnd = lineContent.trim() === text ? lineStart : pos;
    const precedingText = content.slice(start, precedingTextEnd);

    output.push({
      type: 'text',
      start,
      end: pos - 1,
      content: precedingText,
    });

    output.push({
      map: [line, line + 1],
      position: {
        start: pos - lineStart,
        end: pos - lineStart + text.length,
      },
      start: pos,
      end: pos + text.length - 1,
      info: text,
      ...tag,
    });

    start = end + CLOSE.length;
    pos = start - 1;
  }

  output.push({
    type: 'text',
    start,
    end: content.length - 1,
    content: content.slice(start),
  });

  return output;
}
