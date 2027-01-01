import Node from './ast/node';
import transforms from './transforms/index';
import type { AttributeValue, NodeType, ParserArgs, Token } from './types';
import { OPEN } from './utils';

const mappings: Record<string, string> = {
  ordered_list: 'list',
  bullet_list: 'list',
  code_inline: 'code',
  list_item: 'item',
  variable: 'text',
};

function annotate(node: Node, attributes: AttributeValue[]) {
  for (const attribute of attributes) {
    node.annotations.push(attribute);

    const { name, value, type } = attribute;
    if (type === 'attribute') {
      if (['__proto__', 'prototype', 'constructor'].includes(name)) {
        node.errors.push({
          id: 'attribute-name-invalid',
          level: 'critical',
          message: `Invalid attribute name: '${name}'`,
        });
        continue;
      }

      if (
        node.type === 'heading' &&
        name === 'level' &&
        !(Number.isInteger(value) && value >= 1 && value <= 6)
      ) {
        node.errors.push({
          id: 'attribute-value-invalid',
          level: 'error',
          message: `Invalid heading level: '${value}'`,
        });
        continue;
      }

      // biome-ignore lint/suspicious/noPrototypeBuiltins: Object.hasOwn requires ES2022; Markdoc targets ES2021.
      if (Object.prototype.hasOwnProperty.call(node.attributes, name))
        node.errors.push({
          id: 'duplicate-attribute',
          level: 'warning',
          message: `Attribute '${name}' already set`,
        });
      node.attributes[name] = value;
    } else if (type === 'class')
      if (node.attributes.class) node.attributes.class[name] = value;
      else node.attributes.class = { [name]: value };
  }
}

// Plain text of inline tokens, e.g. for an image's alt attribute.
// `token.content` of an image is the raw Markdown of its description.
function inlineText(tokens?: Token[] | null): string {
  let text = '';
  for (const token of tokens ?? []) {
    switch (token.type) {
      case 'text':
      case 'code_inline':
      case 'html_inline':
      case 'html_block':
        text += token.content ?? '';
        break;
      case 'softbreak':
      case 'hardbreak':
        text += '\n';
        break;
      default:
        text += inlineText(token.children);
    }
  }
  return text;
}

function handleAttrs(token: Token, type: string) {
  switch (type) {
    case 'heading':
      // heading_open tokens always have `tag` set (e.g. "h1"-"h6")
      return { level: Number(token.tag!.replace('h', '')) };
    case 'list': {
      const attrs = token.attrs ? Object.fromEntries(token.attrs) : undefined;
      const ordered = token.type.startsWith('ordered');
      return ordered && attrs?.start
        ? { ordered: true, start: attrs.start, marker: token.markup }
        : { ordered, marker: token.markup };
    }
    case 'link': {
      const attrs = Object.fromEntries(token.attrs ?? []);
      return attrs.title
        ? { href: attrs.href, title: attrs.title }
        : { href: attrs.href };
    }
    case 'image': {
      const attrs = Object.fromEntries(token.attrs ?? []);
      const alt = token.children
        ? inlineText(token.children)
        : (token.content ?? '');
      return attrs.title
        ? { alt, src: attrs.src, title: attrs.title }
        : { alt, src: attrs.src };
    }
    case 'em':
    case 'strong':
      return { marker: token.markup };
    case 'text':
    case 'code':
    case 'comment':
      return { content: token.meta?.variable || token.content };
    case 'fence': {
      // fence tokens always have `info` set (empty string if unused)
      const [language] = token.info!.split(' ', 1);
      return language === '' || language === OPEN
        ? { content: token.content }
        : { content: token.content, language };
    }
    case 'td':
    case 'th': {
      if (token.attrs) {
        const attrs = Object.fromEntries(token.attrs);

        let align: 'left' | 'center' | 'right' | undefined;
        if (attrs.style) {
          const style = String(attrs.style);
          if (style.includes('left')) {
            align = 'left';
          } else if (style.includes('center')) {
            align = 'center';
          } else if (style.includes('right')) {
            align = 'right';
          }
        }

        if (align) {
          return { align };
        }
      }
      return {};
    }
    default:
      return {};
  }
}

function handleToken(
  token: Token,
  nodes: Node[],
  file?: string,
  handleSlots?: boolean,
  addLocation?: boolean,
  inlineParent?: Node,
) {
  if (token.type === 'frontmatter') {
    nodes[0].attributes.frontmatter = token.content;
    return;
  }

  if (token.hidden || (token.type === 'text' && token.content === '')) return;

  const errors = token.errors || [];
  const parent = nodes[nodes.length - 1];
  const { tag, attributes, error } = token.meta || {};

  if (token.type === 'annotation') {
    if (inlineParent) return annotate(inlineParent, attributes);

    return parent.errors.push({
      id: 'no-inline-annotations',
      level: 'error',
      message: `Can't apply inline annotations to '${parent.type}'`,
    });
  }

  let typeName = token.type.replace(/_(open|close)$/, '');
  if (mappings[typeName]) typeName = mappings[typeName];

  if (typeName === 'error') {
    const { message, location } = error;
    errors.push({ id: 'parse-error', level: 'critical', message, location });
  }

  if ((token.nesting ?? 0) < 0) {
    if (parent.type === typeName && parent.tag === tag) {
      if (parent.lines && token.map) parent.lines.push(...token.map);
      return nodes.pop();
    }

    errors.push({
      id: 'missing-opening',
      level: 'critical',
      message: `Node '${typeName}' is missing opening`,
    });
  }

  const attrs = handleAttrs(token, typeName);
  const node = new Node(
    typeName as NodeType,
    attrs,
    undefined,
    tag || undefined,
  );
  const { position = {} } = token;

  node.errors = errors;
  if (addLocation !== false) {
    node.lines = token.map || parent.lines || [];
    node.location = {
      file,
      start: {
        line: node.lines[0],
        character: position.start,
      },
      end: {
        line: node.lines[1],
        character: position.end,
      },
    };
  }

  if (inlineParent) node.inline = true;

  if (attributes && ['tag', 'fence', 'image'].includes(typeName))
    annotate(node, attributes);

  if (
    handleSlots &&
    tag === 'slot' &&
    typeof node.attributes.primary === 'string'
  )
    parent.slots[node.attributes.primary] = node;
  else parent.push(node);

  if ((token.nesting ?? 0) > 0) nodes.push(node);

  if (!Array.isArray(token.children)) return;

  if (node.type === 'inline') inlineParent = parent;

  nodes.push(node);

  const isLeafNode = typeName === 'image';
  if (!isLeafNode) {
    for (const child of token.children)
      handleToken(child, nodes, file, handleSlots, addLocation, inlineParent);
  }

  nodes.pop();
}

export default function parser(tokens: Token[], args?: string | ParserArgs) {
  const doc = new Node('document');
  const nodes = [doc];

  if (typeof args === 'string') args = { file: args };

  for (const token of tokens)
    handleToken(token, nodes, args?.file, args?.slots, args?.location);

  if (nodes.length > 1)
    for (const node of nodes.slice(1))
      node.errors.push({
        id: 'missing-closing',
        level: 'critical',
        message: `Node '${node.tag || node.type}' is missing closing`,
      });

  for (const transform of transforms) transform(doc, args?.conditionalTags);

  return doc;
}
