'use strict';

/**
 * Utilitários Molang compatíveis com o Blockbench:
 * - processMolangReturn & invertMolang: portados de JannisX11/blockbench (js/util/molang.ts)
 *   para compatibilidade com animações de arquivos .bbmodel pré-5.0.
 * - evalMolang: avaliador leve para expressões numéricas e funções matemáticas básicas do Molang.
 */

const STRING_NUM_REGEX = /^-?\d+(\.\d+f?)?$/;

function isStringNumber(str) {
  return STRING_NUM_REGEX.test(str);
}

function processMolangReturn(molang, callback) {
  if (molang.includes('return ')) {
    return molang.replace(/return (.+?)(;|$)/g, (match, expression, end) => {
      return `return ${callback(expression)}${end}`;
    });
  }
  const cleaned = molang.replace(/;+$/, '');
  const lastSemicolonIndex = cleaned.lastIndexOf(';');
  if (lastSemicolonIndex === -1) {
    if (cleaned.includes('=')) {
      return `${cleaned};${callback('')}`;
    }
    return callback(cleaned);
  }
  const before = cleaned.substring(0, lastSemicolonIndex);
  const after = cleaned.substring(lastSemicolonIndex + 1);
  if (after.includes('=')) {
    return `${cleaned};${callback('')}`;
  }
  return `${before};${callback(after)}`;
}

const BRACKET_OPEN = '{([';
const BRACKET_CLOSE = '})]';

function invertMolang(molang) {
  if (typeof molang === 'number') {
    return molang === 0 ? 0 : -molang;
  }
  if (molang === '' || molang === '0' || molang == null) {
    return molang;
  }
  const str = String(molang);
  if (isStringNumber(str)) {
    const val = parseFloat(str);
    return (val === 0 ? 0 : -val).toString();
  }

  return processMolangReturn(str, (expression) => {
    let invert = true;
    let bracketDepth = 0;
    let lastOperator;
    let result = '';
    for (const char of expression) {
      if (!bracketDepth) {
        let operator;
        let hadInput = true;
        if (char === '-' && lastOperator !== '*' && lastOperator !== '/') {
          if (!invert && !lastOperator) result += '+';
          invert = false;
          continue;
        } else if (char === ' ' || char === '\n') {
          hadInput = false;
        } else if (char === '+' && lastOperator !== '*' && lastOperator !== '/') {
          result += '-';
          invert = false;
          continue;
        } else if ('?:'.includes(char)) {
          invert = true;
          operator = char;
        } else if (invert) {
          result += '-';
          invert = false;
        } else if ('+-*/&|'.includes(char)) {
          operator = char;
        }
        if (hadInput) {
          lastOperator = operator;
        }
      }
      if (BRACKET_OPEN.includes(char)) {
        bracketDepth++;
      } else if (BRACKET_CLOSE.includes(char)) {
        bracketDepth--;
      }
      result += char;
    }
    return result;
  });
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

const MATH_FUNCS = {
  sin: (x) => Math.sin(x * DEG_TO_RAD),
  cos: (x) => Math.cos(x * DEG_TO_RAD),
  tan: (x) => Math.tan(x * DEG_TO_RAD),
  asin: (x) => Math.asin(x) * RAD_TO_DEG,
  acos: (x) => Math.acos(x) * RAD_TO_DEG,
  atan: (x) => Math.atan(x) * RAD_TO_DEG,
  atan2: (y, x) => Math.atan2(y, x) * RAD_TO_DEG,
  abs: (x) => Math.abs(x),
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  round: (x) => Math.round(x),
  trunc: (x) => Math.trunc(x),
  sqrt: (x) => Math.sqrt(x),
  pow: (a, b) => Math.pow(a, b),
  min: (...args) => Math.min(...args),
  max: (...args) => Math.max(...args),
  clamp: (v, min, max) => Math.min(Math.max(v, min), max),
  lerp: (a, b, t) => a + (b - a) * t,
  lerprotate: (a, b, t) => {
    let diff = ((b - a + 180) % 360 + 360) % 360 - 180;
    return a + diff * t;
  },
  mod: (a, b) => a % b,
  exp: (x) => Math.exp(x),
  ln: (x) => Math.log(x),
  hermite_blend: (t) => 3 * t * t - 2 * t * t * t,
  sign: (x) => Math.sign(x),
};

function tokenize(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      let start = i;
      while (i < src.length && /[0-9.]/.test(src[i])) i++;
      if (src[i] === 'e' || src[i] === 'E') {
        i++;
        if (src[i] === '+' || src[i] === '-') i++;
        while (i < src.length && /[0-9]/.test(src[i])) i++;
      }
      if (src[i] === 'f' || src[i] === 'F') i++;
      tokens.push({ type: 'num', value: parseFloat(src.slice(start, i)) });
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      let start = i;
      while (i < src.length && /[a-zA-Z0-9_.]/.test(src[i])) i++;
      tokens.push({ type: 'id', value: src.slice(start, i).toLowerCase() });
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['<=', '>=', '==', '!=', '&&', '||'].includes(two)) {
      tokens.push({ type: 'op', value: two });
      i += 2;
      continue;
    }
    if ('+-*/%()?:,;<>=!'.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    throw new Error(`Caractere não suportado "${ch}"`);
  }
  return tokens;
}

/**
 * Avalia uma expressão ou número de keyframe compatível com Blockbench Molang.
 * Em caso de expressão complexa/não suportada, chama onUnsupported(rawExpr, err) e retorna 0.
 */
function evalMolang(value, context = {}, onUnsupported = null) {
  if (value == null || value === '') return 0;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  const raw = String(value).trim();
  if (raw === '') return 0;
  if (/^[+-]?(\d+(\.\d*)?|\.\d+)f?$/.test(raw)) {
    const n = parseFloat(raw);
    return Number.isFinite(n) ? n : 0;
  }

  try {
    const tokens = tokenize(raw);
    const temps = Object.create(null);
    let pos = 0;

    const peek = () => tokens[pos];
    const consume = (val) => {
      const t = tokens[pos];
      if (!t || (val !== undefined && t.value !== val)) {
        throw new Error(`Esperado "${val}", encontrado "${t ? t.value : 'EOF'}"`);
      }
      pos++;
      return t;
    };

    function parseTernary() {
      const cond = parseOr();
      if (peek() && peek().value === '?') {
        consume('?');
        const tVal = parseTernary();
        consume(':');
        const fVal = parseTernary();
        return cond ? tVal : fVal;
      }
      return cond;
    }

    function parseOr() {
      let left = parseAnd();
      while (peek() && peek().value === '||') {
        consume('||');
        const right = parseAnd();
        left = (left || right) ? 1 : 0;
      }
      return left;
    }

    function parseAnd() {
      let left = parseEq();
      while (peek() && peek().value === '&&') {
        consume('&&');
        const right = parseAnd();
        left = (left && right) ? 1 : 0;
      }
      return left;
    }

    function parseEq() {
      let left = parseRel();
      while (peek() && (peek().value === '==' || peek().value === '!=')) {
        const op = consume().value;
        const right = parseRel();
        left = op === '==' ? (left === right ? 1 : 0) : (left !== right ? 1 : 0);
      }
      return left;
    }

    function parseRel() {
      let left = parseAdd();
      while (peek() && ['<', '<=', '>', '>='].includes(peek().value)) {
        const op = consume().value;
        const right = parseAdd();
        if (op === '<') left = left < right ? 1 : 0;
        else if (op === '<=') left = left <= right ? 1 : 0;
        else if (op === '>') left = left > right ? 1 : 0;
        else left = left >= right ? 1 : 0;
      }
      return left;
    }

    function parseAdd() {
      let left = parseMul();
      while (peek() && (peek().value === '+' || peek().value === '-')) {
        const op = consume().value;
        const right = parseMul();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    }

    function parseMul() {
      let left = parseUnary();
      while (peek() && ['*', '/', '%'].includes(peek().value)) {
        const op = consume().value;
        const right = parseUnary();
        if (op === '*') left *= right;
        else if (op === '/') left = right === 0 ? 0 : left / right;
        else left = right === 0 ? 0 : left % right;
      }
      return left;
    }

    function parseUnary() {
      if (peek() && peek().value === '-') {
        consume('-');
        return -parseUnary();
      }
      if (peek() && peek().value === '+') {
        consume('+');
        return parseUnary();
      }
      if (peek() && peek().value === '!') {
        consume('!');
        return parseUnary() ? 0 : 1;
      }
      return parsePrimary();
    }

    function parsePrimary() {
      const t = peek();
      if (!t) throw new Error('Fim inesperado da expressão');
      if (t.type === 'num') {
        consume();
        return t.value;
      }
      if (t.value === '(') {
        consume('(');
        const v = parseTernary();
        consume(')');
        return v;
      }
      if (t.type === 'id') {
        consume();
        const id = t.value;
        if (peek() && peek().value === '(') {
          consume('(');
          const args = [];
          if (peek() && peek().value !== ')') {
            args.push(parseTernary());
            while (peek() && peek().value === ',') {
              consume(',');
              args.push(parseTernary());
            }
          }
          consume(')');
          if (id.startsWith('math.')) {
            const fnName = id.slice(5);
            const fn = MATH_FUNCS[fnName];
            if (!fn) throw new Error(`Função math.${fnName} não suportada`);
            return fn(...args);
          }
          throw new Error(`Função "${id}" não suportada`);
        }
        if (id === 'query.anim_time' || id === 'q.anim_time') return context.animTime ?? 0;
        if (id === 'this') return context.lastValue ?? 0;
        if (id === 'math.pi') return Math.PI;
        if (id === 'true') return 1;
        if (id === 'false') return 0;
        if (id in temps) return temps[id];
        throw new Error(`Variável/query Molang não suportada: "${id}"`);
      }
      throw new Error(`Token inesperado "${t.value}"`);
    }

    let lastResult = 0;
    while (pos < tokens.length) {
      if (peek().type === 'id' && peek().value === 'return') {
        consume();
        const val = parseTernary();
        while (peek() && peek().value === ';') consume(';');
        return Number.isFinite(val) ? val : 0;
      }
      if (peek().type === 'id' && tokens[pos + 1] && tokens[pos + 1].value === '=') {
        const varName = consume().value;
        consume('=');
        const val = parseTernary();
        temps[varName] = val;
        lastResult = val;
      } else {
        lastResult = parseTernary();
      }
      if (peek() && peek().value === ';') {
        while (peek() && peek().value === ';') consume(';');
      } else if (pos < tokens.length) {
        throw new Error(`Token inesperado "${peek().value}"`);
      }
    }
    return Number.isFinite(lastResult) ? lastResult : 0;
  } catch (err) {
    if (onUnsupported) {
      onUnsupported(raw, err.message);
    }
    return 0;
  }
}

module.exports = {
  invertMolang,
  processMolangReturn,
  evalMolang,
};
