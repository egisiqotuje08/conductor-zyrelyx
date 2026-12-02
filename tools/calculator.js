'use strict';

const MAX_EXPRESSION_LENGTH = 10_000;
const MAX_TOKENS = 10_000;
const MAX_PARSE_DEPTH = 256;

const NUMBER_RE = /(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
const IDENTIFIER_RE = /[A-Za-z_][A-Za-z0-9_]*/y;
const FUNCTIONS = new Set(['sqrt', 'abs', 'min', 'max', 'round']);

function errorAt(message, position) {
  return new Error(`${message} at position ${position}`);
}

function tokenize(source) {
  const tokens = [];

  function add(token) {
    if (tokens.length >= MAX_TOKENS) {
      throw errorAt('Expression has too many tokens', token.pos);
    }
    tokens.push(token);
  }

  for (let index = 0; index < source.length;) {
    const char = source[index];

    if (/\s/.test(char)) {
      index += 1;
      continue;
    }

    NUMBER_RE.lastIndex = index;
    const numberMatch = NUMBER_RE.exec(source);
    if (numberMatch) {
      const value = Number(numberMatch[0]);
      if (!Number.isFinite(value)) {
        throw errorAt('Number literal is outside the finite range', index);
      }

      add({ type: 'number', value, raw: numberMatch[0], pos: index });
      index += numberMatch[0].length;
      continue;
    }

    IDENTIFIER_RE.lastIndex = index;
    const identifierMatch = IDENTIFIER_RE.exec(source);
    if (identifierMatch) {
      add({
        type: 'identifier',
        value: identifierMatch[0],
        raw: identifierMatch[0],
        pos: index,
      });
      index += identifierMatch[0].length;
      continue;
    }

    if ('+-*/%^(),'.includes(char)) {
      add({ type: char, raw: char, pos: index });
      index += 1;
      continue;
    }

    throw errorAt(`Invalid character "${char}"`, index);
  }

  add({ type: 'eof', pos: source.length });
  return tokens;
}

function finiteResult(value, operation, position) {
  if (!Number.isFinite(value)) {
    throw errorAt(`${operation} produced a non-finite result`, position);
  }
  return value;
}

function applyFunction(name, args, position) {
  function requireExactly(count) {
    if (args.length !== count) {
      throw errorAt(
        `${name} expects exactly ${count} argument${count === 1 ? '' : 's'}`,
        position,
      );
    }
  }

  switch (name) {
    case 'sqrt':
      requireExactly(1);
      if (args[0] < 0) {
        throw errorAt('sqrt requires a non-negative argument', position);
      }
      return finiteResult(Math.sqrt(args[0]), 'sqrt', position);

    case 'abs':
      requireExactly(1);
      return Math.abs(args[0]);

    case 'round':
      requireExactly(1);
      return Math.round(args[0]);

    case 'min':
    case 'max': {
      if (args.length === 0) {
        throw errorAt(`${name} expects at least one argument`, position);
      }

      let result = args[0];
      for (let i = 1; i < args.length; i += 1) {
        result = name === 'min'
          ? Math.min(result, args[i])
          : Math.max(result, args[i]);
      }
      return result;
    }

    default:
      throw errorAt(`Unknown function "${name}"`, position);
  }
}

function evaluate(expr) {
  if (typeof expr !== 'string') {
    throw new TypeError('Expression must be a string');
  }
  if (expr.length > MAX_EXPRESSION_LENGTH) {
    throw errorAt('Expression is too long', MAX_EXPRESSION_LENGTH);
  }

  const tokens = tokenize(expr);
  let cursor = 0;
  let depth = 0;

  const current = () => tokens[cursor];

  function fail(message, token = current()) {
    throw errorAt(message, token.pos);
  }

  function match(type) {
    if (current().type !== type) return false;
    cursor += 1;
    return true;
  }

  function expect(type, message) {
    if (!match(type)) fail(message);
  }

  function withDepth(callback, position) {
    if (depth >= MAX_PARSE_DEPTH) {
      throw errorAt('Expression is too deeply nested', position);
    }

    depth += 1;
    try {
      return callback();
    } finally {
      depth -= 1;
    }
  }

  function parseArguments() {
    const args = [];
    if (match(')')) return args;

    while (true) {
      args.push(parseExpression());

      if (match(',')) continue;
      if (match(')')) return args;

      fail('Expected "," or ")" in function arguments');
    }
  }

  function parsePrimary() {
    const token = current();

    if (token.type === 'number') {
      cursor += 1;
      return token.value;
    }

    if (token.type === '(') {
      cursor += 1;
      const value = withDepth(parseExpression, token.pos);
      expect(')', 'Expected ")" to close group');
      return value;
    }

    if (token.type === 'identifier') {
      cursor += 1;
      const name = token.value;

      if (name === 'pi') return Math.PI;
      if (name === 'e') return Math.E;

      if (!FUNCTIONS.has(name)) {
        fail(`Unknown identifier "${name}"`, token);
      }
      if (!match('(')) {
        fail(`Expected "(" after function "${name}"`);
      }

      const args = withDepth(parseArguments, token.pos);
      return applyFunction(name, args, token.pos);
    }

    fail('Expected a number, constant, function, or parenthesized expression', token);
  }

  // Exponents associate right-to-left; unary signs are accepted on the exponent.
  function parsePower() {
    const left = parsePrimary();

    if (!match('^')) return left;
    const operator = tokens[cursor - 1];
    const right = withDepth(parseUnary, operator.pos);
    return finiteResult(Math.pow(left, right), 'Exponentiation', operator.pos);
  }

  function parseUnary() {
    const token = current();

    if (token.type === '+' || token.type === '-') {
      cursor += 1;
      const value = withDepth(parseUnary, token.pos);
      return token.type === '-'
        ? finiteResult(-value, 'Unary negation', token.pos)
        : value;
    }

    return parsePower();
  }

  function parseMultiplicative() {
    let value = parseUnary();

    while (current().type === '*' || current().type === '/' || current().type === '%') {
      const operator = current();
      cursor += 1;
      const right = parseUnary();

      if (operator.type === '/' && right === 0) {
        fail('Division by zero', operator);
      }
      if (operator.type === '%' && right === 0) {
        fail('Modulo by zero', operator);
      }

      let result;
      if (operator.type === '*') result = value * right;
      else if (operator.type === '/') result = value / right;
      else result = value % right;

      value = finiteResult(result, 'Arithmetic operation', operator.pos);
    }

    return value;
  }

  function parseAdditive() {
    let value = parseMultiplicative();

    while (current().type === '+' || current().type === '-') {
      const operator = current();
      cursor += 1;
      const right = parseMultiplicative();
      const result = operator.type === '+' ? value + right : value - right;
      value = finiteResult(result, 'Arithmetic operation', operator.pos);
    }

    return value;
  }

  function parseExpression() {
    return parseAdditive();
  }

  const result = parseExpression();
  if (current().type !== 'eof') {
    const token = current();
    const label = token.raw || token.type;
    fail(`Unexpected token "${label}"`, token);
  }

  return result;
}

module.exports = { evaluate };
