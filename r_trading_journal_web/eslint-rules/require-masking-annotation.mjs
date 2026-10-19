/**
 * rtj/require-masking-annotation — the automated guard for the amount-masking
 * invariant (privacy toggle, `src/masking-context.tsx`).
 *
 * Every call to a money/quantity formatter must carry an explicit per-call-site
 * masking decision: its output wrapped in `mask(...)` (hidden by the privacy
 * toggle) or `keepVisible(...)` (identity marker documenting a deliberate
 * "public data" decision). Without this rule, a new component — or a new money
 * field in an existing one — would silently render unmasked and nothing would
 * flag it.
 *
 * A formatter call is compliant when an annotator call (`mask` / `keepVisible`,
 * including member calls like `masking.mask`) encloses it within the SAME
 * expression — walking up the AST stops at statement/declaration boundaries,
 * variable declarators, function boundaries, and JSX containers. Composed wraps
 * such as `mask(`${sign}${formatCurrency(x)}`)` therefore count (the decision
 * is still local and explicit), but masking a value in a different statement
 * from where it was formatted does not: wrap at the formatter call instead.
 *
 * Known limitation: matching is name-based. A namespace or aliased import
 * (`fmt.formatCurrency`, `formatCurrency as fc`) bypasses the guard — the
 * codebase uses direct named imports throughout, so keep it that way for
 * these formatters.
 */

/**
 * The formatters whose output is (or can be) a money amount / quantity and
 * therefore needs a masking decision. Kept in sync with the actual formatter
 * exports under `src/utils/` by the allowlist-sync test in
 * `require-masking-annotation.test.mjs` — adding a formatter without
 * classifying it there fails the test suite.
 */
export const GUARDED_FORMATTERS = new Set([
  'formatCurrency',
  'formatNumberClean',
  'formatPriceCompact',
  // The generic formatter is guarded too, so a quantity can't bypass the rule
  // by being formatted with it. Percent renders through it simply annotate
  // with keepVisible. (formatPercent / formatReturnR are unguarded: their
  // output is a percentage / R multiple, public by construction.)
  'formatDecimal',
]);

const ANNOTATORS = new Set(['mask', 'keepVisible']);

/** Node types that end the upward walk: past these, an enclosing annotator
 * call is no longer "the same expression" making a local decision. */
function isBoundary(node) {
  return (
    node.type.endsWith('Statement') ||
    node.type.endsWith('Declaration') ||
    node.type === 'VariableDeclarator' ||
    node.type === 'ArrowFunctionExpression' ||
    node.type === 'FunctionExpression' ||
    node.type === 'JSXExpressionContainer' ||
    node.type === 'JSXElement' ||
    node.type === 'JSXFragment' ||
    node.type === 'JSXAttribute' ||
    node.type === 'Program'
  );
}

function isAnnotatorCall(node) {
  if (node.type !== 'CallExpression') return false;
  const callee = node.callee;
  if (callee.type === 'Identifier') return ANNOTATORS.has(callee.name);
  return (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.property.type === 'Identifier' &&
    ANNOTATORS.has(callee.property.name)
  );
}

export default {
  meta: {
    type: 'problem',
    docs: {
      description:
        'require every money/quantity formatter output to be wrapped in mask(...) or keepVisible(...)',
    },
    schema: [],
    messages: {
      missingAnnotation:
        'Wrap this {{ name }}(...) output in mask(...) (src/masking-context.tsx — hidden by the privacy toggle) or keepVisible(...) (src/utils/masking.ts — documents an explicit public-data decision).',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (
          node.callee.type !== 'Identifier' ||
          !GUARDED_FORMATTERS.has(node.callee.name)
        ) {
          return;
        }
        let current = node.parent;
        while (current) {
          if (isAnnotatorCall(current)) return;
          if (isBoundary(current)) break;
          current = current.parent;
        }
        context.report({
          node,
          messageId: 'missingAnnotation',
          data: { name: node.callee.name },
        });
      },
    };
  },
};
