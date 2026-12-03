import type Func from './ast/function';
import type Node from './ast/node';
import type Var from './ast/variable';
import type Tag from './tag';

export type { Node, Tag };
export declare type Function = Func;
export declare type Variable = Var;

export type MaybePromise<T> = T | Promise<T>;

export interface AstType {
  readonly $$mdtype: 'Function' | 'Node' | 'Variable';
  resolve(config: Config): any;
}

export type AttributeValue = {
  type: string;
  name: string;
  value: any;
};

export type Config<R = string> = Readonly<ConfigType<R>>;

export type ConfigType<R = string> = Partial<{
  nodes: Partial<Record<NodeType, Schema<ConfigType, R>>>;
  tags: Record<string, Schema>;
  variables: Record<string, any>;
  functions: Record<string, ConfigFunction>;
  partials: Record<string, any>;
  validation?: {
    parents?: Node[];
    validateFunctions?: boolean;
    environment?: string;
  };
}>;

export type ConfigFunction = {
  returns?: ValidationType | ValidationType[];
  parameters?: Record<string, SchemaAttribute>;
  transform?(parameters: Record<string, any>, config: Config): any;
  validate?(fn: Func, config: Config): ValidationError[];
};

export interface CustomAttributeTypeInterface {
  transform?(value: any, config: Config): Scalar;
  validate?(value: any, config: Config, name: string): ValidationError[];
}

export interface CustomAttributeType {
  new (): CustomAttributeTypeInterface;
  readonly prototype: CustomAttributeTypeInterface;
}

export type Location = {
  file?: string;
  start: LocationEdge;
  end: LocationEdge;
};

export type LocationEdge = {
  line: number;
  character?: number;
};

export type NodeType =
  | 'blockquote'
  | 'code'
  | 'comment'
  | 'document'
  | 'em'
  | 'error'
  | 'fence'
  | 'hardbreak'
  | 'heading'
  | 'hr'
  | 'image'
  | 'inline'
  | 'item'
  | 'link'
  | 'list'
  | 'node'
  | 'paragraph'
  | 's'
  | 'softbreak'
  | 'strong'
  | 'table'
  | 'tag'
  | 'tbody'
  | 'td'
  | 'text'
  | 'th'
  | 'thead'
  | 'tr';

export type Primitive = null | boolean | number | string;

export type RenderableTreeNode = Tag | Scalar;
export type RenderableTreeNodes = RenderableTreeNode | RenderableTreeNode[];

export type Scalar = Primitive | Scalar[] | { [key: string]: Scalar };

export interface MarkdownRenderContext<D = Record<string, any>> {
  /** The `data` passed to `render`, shared by every handler in the tree. */
  data: D;
  renderChildren(content: RenderableTreeNodes): Node[];
}

export type MarkdownRenderHandler<D = Record<string, any>> =
  | 'children'
  | 'none'
  | ((tag: Tag, context: MarkdownRenderContext<D>) => Node | Node[]);

/**
 * Called when a handler throws or returns content that cannot be rendered as
 * Markdown. Returns the nodes to render in place of the tag, or nothing to omit
 * it. Errors thrown from it abort rendering.
 */
export type MarkdownRenderErrorHandler<D = Record<string, any>> = (
  error: unknown,
  tag: Tag,
  context: MarkdownRenderContext<D>,
) => Node | Node[] | undefined;

export interface MarkdownRenderOptions<D = Record<string, any>> {
  handlers?: Record<string, MarkdownRenderHandler<D>>;
  /** Render-time data passed to handlers as `context.data`. */
  data?: D;
  onError?: MarkdownRenderErrorHandler<D>;
}

export type SchemaChild = NodeType;

export type Schema<C extends Config = Config, R = string> = {
  render?: R;
  children?: SchemaChild[];
  attributes?: Record<string, SchemaAttribute>;
  slots?: Record<string, SchemaSlot>;
  selfClosing?: boolean;
  inline?: boolean;
  transform?(node: Node, config: C): MaybePromise<RenderableTreeNodes>;
  validate?(node: Node, config: C): MaybePromise<ValidationError[]>;
  description?: string;
};

export type SchemaAttribute = {
  type?: ValidationType | ValidationType[];
  render?: boolean | string;
  default?: any;
  required?: boolean;
  matches?: SchemaMatches | ((config: Config) => SchemaMatches);
  validate?(value: any, config: Config, name: string): ValidationError[];
  errorLevel?: ValidationError['level'];
  description?: string;
};

export type SchemaMatches = RegExp | string[] | null;

export type SchemaSlot = {
  render?: boolean | string;
  required?: boolean;
};

export interface Transformer {
  findSchema(node: Node, config: Config): Schema | undefined;
  node(node: Node, config: Config): MaybePromise<RenderableTreeNodes>;
  attributes(node: Node, config: Config): Record<string, any>;
  children(node: Node, config: Config): RenderableTreeNode[];
}

export type ValidationError = {
  id: string;
  level: 'debug' | 'info' | 'warning' | 'error' | 'critical';
  message: string;
  location?: Location;
};

// Markdoc's own loose token shape. It's compatible with markdown-it's real
// `Token` class, but also covers the lightweight pseudo-tokens `parseTags`
// builds for inline tag content, which aren't real markdown-it tokens.
export type Token = {
  type: string;
  tag?: string;
  attrs?: Array<[string, string | number]> | null;
  map?: number[] | null;
  nesting?: -1 | 0 | 1;
  level?: number;
  children?: Token[] | null;
  content?: string;
  markup?: string;
  info?: string;
  meta?: Record<string, any> | null;
  block?: boolean;
  hidden?: boolean;
  errors?: ValidationError[];
  position?: { start?: number; end?: number };
  start?: number;
  end?: number;
};

export type ValidateError = {
  type: string;
  lines: number[];
  location?: Location;
  error: ValidationError;
};

export type ValidationType =
  | CustomAttributeType
  | typeof String
  | typeof Number
  | typeof Boolean
  | typeof Object
  | typeof Array
  | 'String'
  | 'Number'
  | 'Boolean'
  | 'Object'
  | 'Array';

export type Value = AstType | Scalar;

export type ParserArgs = {
  file?: string;
  slots?: boolean;
  location?: boolean;
  // A list of tags that are allowed to wrap table body content.
  // During table transformation, these tags are kept as wrappers in tbody.
  // Tags not in this list that appear between table rows are dropped, which prevents arbitrary custom components from wrapping rows in ways that could produce invalid HTML.
  // @default ['if'] - By default, only the markdoc native conditional tag (`if`) is set
  conditionalTags?: string[];
};
