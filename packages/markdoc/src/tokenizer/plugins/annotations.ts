import type {
  Delimiter,
  MarkdownIt,
  Token as MarkdownItToken,
  StateBlock,
  StateCore,
  StateInline,
} from 'markdown-it';
import Function from '../../ast/function';
import Variable from '../../ast/variable';
import { parse, SyntaxError } from '../../grammar/tag';

import type { AttributeValue, Token } from '../../types';
import {
  CLOSE,
  findTagEnd,
  OPEN,
  parseTags,
  UNTERMINATED_STRING_ERROR,
} from '../../utils';

type StateWithDelimiters = (StateBlock | StateInline) & {
  delimiters?: Delimiter[];
};
// FenceToken combines markdown-it and Markdoc token types, using the more
// specific markdown-it type for fields it defines (e.g. `info`, `content`,
// `tag`), and Markdoc's own type for fields it overrides at runtime
// (`errors`, `children`, `meta`). Previously we used module augmentation
// (global.d.ts) to extend markdown-it's Token directly, but markdown-it 15
// no longer exposes an augmentable module path for it.
type FenceToken = Omit<MarkdownItToken, 'children' | 'meta'> &
  Pick<Token, 'errors' | 'children' | 'meta'>;

function createToken(
  state: StateWithDelimiters,
  content: string,
  contentStart?: number,
): Token {
  try {
    const { type, meta, nesting = 0 } = parse(content, { Variable, Function });
    const token = state.push(type, '', nesting);
    token.info = content;
    token.meta = meta;

    if (!state.delimiters) {
      state.delimiters = [];
    }

    return token;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;

    const {
      message,
      location: { start, end },
    } = error as SyntaxError;
    const location = contentStart
      ? {
          start: { offset: start.offset + contentStart },
          end: { offset: end.offset + contentStart },
        }
      : null;

    const token = state.push('error', '', 0);
    token.meta = { error: { message, location } };
    return token;
  }
}

function block(
  state: StateBlock,
  startLine: number,
  _endLine: number,
  silent: boolean,
): boolean {
  const start = state.bMarks[startLine] + state.tShift[startLine];
  const finish = state.eMarks[startLine];

  if (!state.src.startsWith(OPEN, start)) return false;

  const tagEnd = findTagEnd(state.src, start);
  const lastPossible = state.src.slice(0, finish).trim().length;

  if (!tagEnd || tagEnd < lastPossible - CLOSE.length) return false;

  const contentStart = start + OPEN.length;
  const lines = state.src
    .slice(start, tagEnd + CLOSE.length)
    .split('\n').length;
  const text = state.getLines(startLine, startLine + lines, 0, false);
  const contentEnd = findTagEnd(text);
  if (contentEnd === null) return false;

  const content = text
    .slice(text.indexOf(OPEN) + OPEN.length, contentEnd)
    .trim();

  if (content[0] === '$') return false;

  if (silent) return true;

  const token = createToken(state, content, contentStart);
  token.map = [startLine, startLine + lines];
  state.line += lines;
  return true;
}

function inline(state: StateInline, silent: boolean): boolean {
  if (!state.src.startsWith(OPEN, state.pos)) return false;

  const tagEnd = findTagEnd(state.src, state.pos);
  if (!tagEnd) {
    // `findTagEnd` only misses a closing delimiter that exists later in the
    // content when a string attribute is never closed, e.g.
    // `{% foo bar="baz %}`. Report that as an error instead of silently
    // treating the tag as text.
    const close = state.src.indexOf(CLOSE, state.pos + OPEN.length);
    if (close === -1) return false;

    if (!silent) {
      const token = state.push('error', '', 0);
      token.info = state.src.slice(state.pos, close + CLOSE.length);
      token.meta = { error: { message: UNTERMINATED_STRING_ERROR } };
    }

    state.pos = close + CLOSE.length;
    return true;
  }

  const content = state.src.slice(state.pos + OPEN.length, tagEnd);
  if (!silent) createToken(state, content.trim());

  state.pos = tagEnd + CLOSE.length;
  return true;
}

function core(state: StateCore) {
  for (const raw of state.tokens) {
    if (raw.type !== 'fence') continue;

    const token: FenceToken = raw;
    if (!token.map) continue;

    if (token.info.includes(OPEN)) {
      const start = token.info.indexOf(OPEN);
      const end = findTagEnd(token.info, start);
      const content = token.info.slice(start + OPEN.length, end ?? undefined);

      try {
        const { meta } = parse(content.trim(), { Variable, Function });
        token.meta = meta;
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        if (!token.errors) token.errors = [];
        token.errors.push({
          id: 'fence-tag-error',
          level: 'error',
          message: `Syntax error in fence tag: ${
            (error as SyntaxError).message
          }`,
        });
      }
    }

    if (
      token?.meta?.attributes?.find(
        (attr: AttributeValue) => attr.name === 'process' && !attr.value,
      )
    )
      continue;

    token.children = parseTags(token.content, token.map[0]);
  }
}

export default function plugin(md: MarkdownIt /* options */) {
  md.block.ruler.before('paragraph', 'annotations', block, {
    alt: ['paragraph', 'blockquote'],
  });
  md.inline.ruler.push('containers', inline);
  md.core.ruler.push('annotations', core);
}
