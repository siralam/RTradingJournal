// @ts-check
/**
 * Ban the Decimal methods that can print exponent notation.
 *
 * decimal.js prints a value below 1e-7 in exponent form: 0.00000001 BTC
 * becomes "1e-8". The wire contract (conventions #9) allows plain decimal
 * strings only, so the web rejects such a value and shows `--` instead of
 * the real number. Use `toFixed()` (no argument: the exact value, never an
 * exponent) or `serializeDecimal()` (computed values, capped at 20 dp).
 *
 * Caught on any value whose type is a Decimal (also inside a union, an
 * intersection or a generic `T extends Decimal`):
 *   d.toString()  d.toJSON()  d.valueOf()  d.toPrecision()  d.toExponential()
 *   d['toString']()   String(d)
 * `${d}` and `'' + d` are already errors under typescript-eslint's
 * `restrict-template-expressions` / `restrict-plus-operands`.
 *
 * NOT caught: `JSON.stringify` of an object that holds a Decimal (it calls
 * `toJSON` inside), and a Decimal hidden behind `any` / `unknown`. Response
 * DTOs therefore type money fields as `string`, never as Decimal.
 *
 * Needs type information (the backend lint already has it).
 */
const EXPONENT_METHODS = new Set([
  'toString',
  'toJSON',
  'valueOf',
  'toPrecision',
  'toExponential',
]);

export default {
  meta: {
    type: 'problem',
    messages: {
      noToString:
        'A Decimal turned into text this way prints values below 1e-7 as "1e-8", which the wire contract forbids. Use .toFixed() or serializeDecimal().',
    },
    schema: [],
  },
  create(context) {
    const services = context.sourceCode.parserServices;
    // Fail loudly rather than silently checking nothing: without type
    // information this rule cannot see which values are Decimals.
    if (!services?.program) {
      throw new Error(
        'rtj/no-decimal-to-string needs type information (parserOptions.projectService).',
      );
    }
    const checker = services.program.getTypeChecker();

    /** @param {import('typescript').Type} type @returns {boolean} */
    const typeIsDecimal = (type) => {
      if (type.isUnionOrIntersection()) return type.types.some(typeIsDecimal);
      if (type.isTypeParameter()) {
        const constraint = checker.getBaseConstraintOfType(type);
        return constraint !== undefined && constraint !== type
          ? typeIsDecimal(constraint)
          : false;
      }
      return type.getSymbol()?.getName() === 'Decimal';
    };
    /** @param {import('estree').Node} node */
    const isDecimal = (node) =>
      typeIsDecimal(
        checker.getNonNullableType(services.getTypeAtLocation(node)),
      );

    /** @param {import('estree').MemberExpression} callee */
    const methodName = (callee) => {
      if (!callee.computed && callee.property.type === 'Identifier') {
        return callee.property.name;
      }
      if (
        callee.computed &&
        callee.property.type === 'Literal' &&
        typeof callee.property.value === 'string'
      ) {
        return callee.property.value;
      }
      return null;
    };

    return {
      CallExpression(node) {
        const { callee } = node;
        if (callee.type === 'MemberExpression') {
          const name = methodName(callee);
          if (name && EXPONENT_METHODS.has(name) && isDecimal(callee.object)) {
            context.report({ node, messageId: 'noToString' });
          }
        } else if (
          callee.type === 'Identifier' &&
          callee.name === 'String' &&
          node.arguments.length === 1 &&
          node.arguments[0].type !== 'SpreadElement' &&
          isDecimal(node.arguments[0])
        ) {
          context.report({ node, messageId: 'noToString' });
        }
      },
    };
  },
};
