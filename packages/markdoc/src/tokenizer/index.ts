import { LinkifyIt, REBuilder } from 'linkify-it';
import type { MarkdownIt as MarkdownItParser } from 'markdown-it';
import MarkdownIt from 'markdown-it';
import type { Token } from '../types';
import annotations from './plugins/annotations';
import comments from './plugins/comments';
import frontmatter from './plugins/frontmatter';
import link from './plugins/link';

export type LinkPluginOptions = { validatedProtocols: string[] };

// Keep public options independent of the bundled parser's type dependencies.
// spec/types/tokenizer-options.ts checks compatibility with markdown-it.
export type TokenizerOptions = {
  html?: boolean;
  xhtmlOut?: boolean;
  breaks?: boolean;
  langPrefix?: string;
  linkify?: boolean;
  typographer?: boolean;
  quotes?: string | string[];
  highlight?:
    | ((content: string, language: string, attributes: string) => string)
    | null;
  maxNesting?: number;
  allowIndentation?: boolean;
  allowComments?: boolean;
  allowLinkValidation?: boolean;
  linkValidationOptions?: LinkPluginOptions;
};

class LinkRegexBuilder extends REBuilder {
  get_domain() {
    if (!this.cache.src_domain) {
      const ordinary = this.get_pseudo_letter().source;
      // Only non-final labels can contain underscores, so closing emphasis
      // delimiters cannot become part of the hostname.
      const underscore = `_(?=(?:[-_]|${ordinary}){0,62}\\.)`;
      const letter = `(?:${underscore}|${ordinary})`;
      // Punycode already matches this rule; a separate branch overlaps it.
      this.cache.src_domain = new RegExp(
        `(?:${letter}|${letter}(?:-|${letter}){0,61}${letter})`,
      );
    }
    return this.cache.src_domain;
  }
}

export default class Tokenizer {
  private parser: MarkdownItParser;

  constructor(config: TokenizerOptions = {}) {
    this.parser = new MarkdownIt(config);
    // Support URL hostnames with underscores using linkify-it's extension API.
    this.parser.linkify = new LinkifyIt({ rebuilder: new LinkRegexBuilder() });
    this.parser.use(annotations);
    this.parser.use(frontmatter);

    this.parser.disable([
      'lheading',
      // Disable indented `code_block` support https://spec.commonmark.org/0.30/#indented-code-block
      'code',
    ]);

    if (config.allowComments) this.parser.use(comments);
    if (config.allowLinkValidation) {
      // Set http and https as the default protocols to validate
      this.parser.use(
        link,
        config.linkValidationOptions ?? {
          validatedProtocols: ['http', 'https'],
        },
      );
    }
  }

  tokenize(content: string): Token[] {
    return this.parser.parse(content.toString(), {});
  }
}
