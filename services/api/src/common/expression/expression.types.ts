/*
 * DP-MASTER WP-31.S1. The controlled-expression engine: a restricted grammar parsed into a
 * typed AST and evaluated by a closed function library. There is no eval, no Function
 * constructor and no user-supplied code anywhere in it. WP-33 and WP-34 reuse this engine
 * rather than growing a second one.
 */
export const EXPRESSION_LIMITS = {
  /** Source text length. */
  maxSourceLength: 2000,
  /** Syntactic nesting: parentheses, call arguments and unary minus. */
  maxNesting: 24,
  /** Height of the finished tree, which long operator chains also raise. */
  maxDepth: 64,
  /** Nodes in the tree. */
  maxNodes: 200,
  /** Arguments to one call. */
  maxArguments: 16,
  /** Evaluation steps; the deterministic bound. */
  maxEvalSteps: 2000,
  /** Wall-clock backstop in milliseconds. */
  maxEvalMs: 25,
} as const;

export const FUNCTION_NAMES = [
  'min',
  'max',
  'sum',
  'avg',
  'ratio',
  'coalesce',
  'if',
] as const;
export type FunctionName = (typeof FUNCTION_NAMES)[number];

export type ArithmeticOp = '+' | '-' | '*' | '/';
export type ComparisonOp = '<' | '<=' | '>' | '>=' | '==' | '!=';

export type ExprNode = (
  | { t: 'num'; v: string }
  | { t: 'ref'; key: string }
  | { t: 'neg'; a: ExprNode }
  | { t: 'bin'; op: ArithmeticOp; a: ExprNode; b: ExprNode }
  | { t: 'cmp'; op: ComparisonOp; a: ExprNode; b: ExprNode }
  | { t: 'call'; fn: FunctionName; args: ExprNode[] }
) & { pos: number; depth: number };

export type ExpressionProblem = {
  code: string;
  message: string;
  position: number;
};

export type ParseResult =
  | { ok: true; ast: ExprNode; nodeCount: number }
  | { ok: false; problems: ExpressionProblem[] };

export type NotAvailableReason =
  | 'MISSING_INPUT'
  | 'INVALID_INPUT'
  | 'DIVISION_BY_ZERO'
  | 'OVERFLOW'
  | 'BUDGET_EXCEEDED';

export type EvaluationResult =
  | { status: 'VALUE'; value: string }
  | {
      status: 'NOT_AVAILABLE';
      reason: NotAvailableReason;
      /** Metric keys behind a missing or invalid input; empty otherwise. */
      metrics: string[];
    };

export type InputValue = string | number | null | undefined;
