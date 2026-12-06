// AST evaluation against a cell reader.
import type { Node } from './parser';
import { CellError, ERR, Scalar, isError, toNumber, toText, toBool, compare } from './values';
import { FUNCTIONS, Arg, RangeVal, isRange, pow } from './functions';

export interface EvalEnv {
  /** id of the sheet the formula lives on */
  sheet: number;
  /** sheet name -> id, or null when it does not exist */
  sheetId(name: string): number | null;
  /** current value of a cell */
  read(sheet: number, row: number, col: number): Scalar;
}

function sheetOf(env: EvalEnv, name: string | undefined): number | CellError {
  if (name === undefined) return env.sheet;
  const id = env.sheetId(name);
  return id === null ? ERR.ref('Sheet "' + name + '" does not exist.') : id;
}

function evalArg(n: Node, env: EvalEnv): Arg {
  if (n.t === 'range') {
    const s = sheetOf(env, n.sheet);
    if (isError(s)) return s;
    const r1 = Math.min(n.a.row, n.b.row), r2 = Math.max(n.a.row, n.b.row);
    const c1 = Math.min(n.a.col, n.b.col), c2 = Math.max(n.a.col, n.b.col);
    const rv: RangeVal = { kind: 'range', rows: r2 - r1 + 1, cols: c2 - c1 + 1, at: (r, c) => env.read(s, r1 + r, c1 + c), key: s + ':' + r1 + ':' + c1 + ':' + r2 + ':' + c2 };
    return rv;
  }
  if (n.t === 'ref') {
    // a single-cell reference behaves like a 1x1 range inside functions, so AVERAGE(A1) skips text like Sheets does
    const s = sheetOf(env, n.sheet);
    if (isError(s)) return s;
    const row = n.row, col = n.col;
    const rv: RangeVal = { kind: 'range', rows: 1, cols: 1, at: () => env.read(s, row, col), key: s + ':' + row + ':' + col + ':' + row + ':' + col };
    return rv;
  }
  return evalNode(n, env);
}

export function evalNode(n: Node, env: EvalEnv): Scalar {
  switch (n.t) {
    case 'num': return fix(n.v);
    case 'str': return n.v;
    case 'bool': return n.v;
    case 'empty': return null;
    case 'err': return new CellError(n.v, 'Error value in the formula.');
    case 'badref': return ERR.ref();
    case 'paren': return evalNode(n.e, env);
    case 'ref': {
      const s = sheetOf(env, n.sheet);
      if (isError(s)) return s;
      return env.read(s, n.row, n.col);
    }
    case 'range': {
      const a = evalArg(n, env);
      if (isRange(a)) return a.rows === 1 && a.cols === 1 ? a.at(0, 0) : ERR.value('A range can not be used as a single value here.');
      return a;
    }
    case 'unary': {
      const v = toNumber(evalNode(n.e, env));
      if (isError(v)) return v;
      return n.op === '-' ? -v : v;
    }
    case 'pct': {
      const v = toNumber(evalNode(n.e, env));
      return isError(v) ? v : v / 100;
    }
    case 'bin': return binary(n.op, evalNode(n.l, env), evalNode(n.r, env));
    case 'call': return call(n.name, n.args, env);
  }
}

function fix(x: number): Scalar {
  if (!isFinite(x) || isNaN(x)) return ERR.num();
  return x;
}

function binary(op: string, l: Scalar, r: Scalar): Scalar {
  if (op === '&') {
    const a = toText(l); if (isError(a)) return a;
    const b = toText(r); if (isError(b)) return b;
    return a + b;
  }
  if (op === '=' || op === '<>' || op === '<' || op === '>' || op === '<=' || op === '>=') {
    if (isError(l)) return l;
    if (isError(r)) return r;
    const c = compare(l, r);
    switch (op) {
      case '=': return c === 0;
      case '<>': return c !== 0;
      case '<': return c < 0;
      case '>': return c > 0;
      case '<=': return c <= 0;
      default: return c >= 0;
    }
  }
  const a = toNumber(l); if (isError(a)) return a;
  const b = toNumber(r); if (isError(b)) return b;
  switch (op) {
    case '+': return fix(a + b);
    case '-': return fix(a - b);
    case '*': return fix(a * b);
    case '/': return b === 0 ? ERR.div0() : fix(a / b);
    case '^': return pow(a, b);
  }
  return ERR.parse('Unknown operator ' + op);
}

const NEEDS_ARGS = new Set(['SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'COUNTA', 'PRODUCT', 'MEDIAN', 'AND', 'OR', 'CONCATENATE', 'CONCAT']);
function call(name: string, argNodes: Node[], env: EvalEnv): Scalar {
  // lazy functions first
  if (name === 'IF') {
    if (argNodes.length < 2 || argNodes.length > 3) return ERR.parse('IF takes 2 or 3 arguments.');
    const c = toBool(evalNode(argNodes[0], env));
    if (isError(c)) return c;
    if (c) return argNodes[1].t === 'empty' ? 0 : evalNode(argNodes[1], env);
    if (argNodes.length < 3) return false;
    return argNodes[2].t === 'empty' ? 0 : evalNode(argNodes[2], env);
  }
  if (name === 'IFERROR') {
    if (argNodes.length < 1 || argNodes.length > 2) return ERR.parse('IFERROR takes 1 or 2 arguments.');
    const v = evalNode(argNodes[0], env);
    if (!isError(v)) return v;
    return argNodes.length > 1 ? evalNode(argNodes[1], env) : '';
  }
  const fn = FUNCTIONS[name];
  if (!fn) return ERR.name(name);
  if (argNodes.length === 0 && NEEDS_ARGS.has(name)) return ERR.parse(name + ' needs at least one argument.');
  const args = argNodes.map((a) => evalArg(a, env));
  try {
    return fn(args);
  } catch (e) {
    return ERR.value(String((e as Error).message || e));
  }
}
