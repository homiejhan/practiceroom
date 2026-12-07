/**
 * The keyword shortcuts the function tool understands, for the guide behind
 * the board's "?" button.
 *
 * These are MathLive's own inline shortcuts (its INLINE_SHORTCUTS table): typing
 * the keys turns them into the symbol as you type. The list is a selection of
 * the ones useful in school maths. `before` is what has to come first for a
 * shortcut that only works after a number or a letter, and `expect` is a piece
 * of the LaTeX the field holds afterwards; the browser tests type every entry
 * and check for it, so the guide cannot drift from what MathLive does.
 */

export interface GuideEntry {
  /** What to type. */
  keys: string
  /** What it becomes, as LaTeX for the guide to show. */
  shows: string
  name: string
  /** Typed first in the test, and named in the guide, when the shortcut needs it. */
  before?: string
  /** Part of the field's LaTeX after typing `before` and `keys`. */
  expect: string
}

export interface GuideSection {
  title: string
  entries: GuideEntry[]
}

export const MATH_GUIDE: GuideSection[] = [
  {
    title: 'Building blocks',
    entries: [
      { keys: '/', shows: '\\frac{a}{b}', name: 'Fraction', before: 'a', expect: '\\frac' },
      { keys: '^', shows: 'x^{2}', name: 'Exponent', before: 'x', expect: '^' },
      { keys: '_', shows: 'x_{1}', name: 'Subscript', before: 'x', expect: '_' },
      { keys: 'sqrt', shows: '\\sqrt{x}', name: 'Square root', expect: '\\sqrt{' },
      { keys: 'cbrt', shows: '\\sqrt[3]{x}', name: 'Cube root', expect: '\\sqrt[3]' },
      { keys: 'nthroot', shows: '\\sqrt[n]{x}', name: 'nth root', expect: '\\sqrt[' },
      { keys: 'floor', shows: '\\lfloor x \\rfloor', name: 'Floor', expect: '\\lfloor' },
      { keys: 'ceil', shows: '\\lceil x \\rceil', name: 'Ceiling', expect: '\\lceil' },
    ],
  },
  {
    title: 'Functions',
    entries: [
      { keys: 'sin', shows: '\\sin', name: 'Sine', expect: '\\sin' },
      { keys: 'cos', shows: '\\cos', name: 'Cosine', expect: '\\cos' },
      { keys: 'tan', shows: '\\tan', name: 'Tangent', expect: '\\tan' },
      { keys: 'csc', shows: '\\csc', name: 'Cosecant', expect: '\\csc' },
      { keys: 'sec', shows: '\\sec', name: 'Secant', expect: '\\sec' },
      { keys: 'cot', shows: '\\cot', name: 'Cotangent', expect: '\\cot' },
      { keys: 'arcsin', shows: '\\arcsin', name: 'Inverse sine', expect: '\\arcsin' },
      { keys: 'arccos', shows: '\\arccos', name: 'Inverse cosine', expect: '\\arccos' },
      { keys: 'arctan', shows: '\\arctan', name: 'Inverse tangent', expect: '\\arctan' },
      { keys: 'ln', shows: '\\ln', name: 'Natural log', expect: '\\ln' },
      { keys: 'log', shows: '\\log_{b}', name: 'Log, with a base', expect: '\\log_' },
      { keys: 'exp', shows: '\\exp', name: 'Exponential', expect: '\\exp' },
    ],
  },
  {
    title: 'Calculus',
    entries: [
      { keys: 'lim', shows: '\\lim_{x\\to a}', name: 'Limit', expect: '\\lim_' },
      { keys: 'int', shows: '\\int_{a}^{b}', name: 'Integral', expect: '\\int_' },
      { keys: 'dx', shows: '\\mathrm{d}x', name: 'dx', expect: '\\differentialD x' },
      { keys: 'sum', shows: '\\sum_{i}^{n}', name: 'Sum', expect: '\\sum_' },
      { keys: 'prod', shows: '\\prod_{i}^{n}', name: 'Product', expect: '\\prod_' },
      { keys: 'del', shows: '\\partial', name: 'Partial', expect: '\\partial' },
      { keys: 'nabla', shows: '\\nabla', name: 'Gradient', expect: '\\nabla' },
      { keys: 'infty', shows: '\\infty', name: 'Infinity (or oo)', expect: '\\infty' },
    ],
  },
  {
    title: 'Operators and relations',
    entries: [
      { keys: '*', shows: 'a\\cdot b', name: 'Times (dot)', before: 'a', expect: '\\cdot' },
      { keys: 'xx', shows: '\\times', name: 'Times (cross)', before: '2', expect: '\\times' },
      { keys: '-:', shows: '\\div', name: 'Divide', before: '6', expect: '\\div' },
      { keys: '+-', shows: '\\pm', name: 'Plus or minus', expect: '\\pm' },
      { keys: '<=', shows: '\\le', name: 'At most', expect: '\\le' },
      { keys: '>=', shows: '\\ge', name: 'At least', expect: '\\ge' },
      { keys: '!=', shows: '\\ne', name: 'Not equal', expect: '\\ne' },
      { keys: '~~', shows: '\\approx', name: 'About equal', expect: '\\approx' },
      { keys: '->', shows: '\\to', name: 'Arrow', expect: '\\to' },
      { keys: '=>', shows: '\\Rightarrow', name: 'Implies', expect: '\\Rightarrow' },
      { keys: '<=>', shows: '\\iff', name: 'If and only if', expect: '\\iff' },
      { keys: 'deg', shows: '30\\degree', name: 'Degrees', before: '30', expect: '\\degree' },
      { keys: ':.', shows: '\\therefore', name: 'Therefore', expect: '\\therefore' },
      { keys: '...', shows: '\\ldots', name: 'And so on', expect: '\\ldots' },
    ],
  },
  {
    title: 'Greek letters',
    entries: [
      { keys: 'alpha', shows: '\\alpha', name: 'alpha', expect: '\\alpha' },
      { keys: 'beta', shows: '\\beta', name: 'beta', expect: '\\beta' },
      { keys: 'gamma', shows: '\\gamma', name: 'gamma', expect: '\\gamma' },
      { keys: 'delta', shows: '\\delta', name: 'delta', expect: '\\delta' },
      { keys: 'Delta', shows: '\\Delta', name: 'Delta', expect: '\\Delta' },
      { keys: 'epsilon', shows: '\\epsilon', name: 'epsilon', expect: '\\epsilon' },
      { keys: 'theta', shows: '\\theta', name: 'theta', expect: '\\theta' },
      { keys: 'lambda', shows: '\\lambda', name: 'lambda', expect: '\\lambda' },
      { keys: 'mu', shows: '\\mu', name: 'mu', expect: '\\mu' },
      { keys: 'pi', shows: '\\pi', name: 'pi', expect: '\\pi' },
      { keys: 'rho', shows: '\\rho', name: 'rho', expect: '\\rho' },
      { keys: 'sigma', shows: '\\sigma', name: 'sigma', expect: '\\sigma' },
      { keys: 'Sigma', shows: '\\Sigma', name: 'Sigma', expect: '\\Sigma' },
      { keys: 'tau', shows: '\\tau', name: 'tau', expect: '\\tau' },
      { keys: 'phi', shows: '\\phi', name: 'phi', expect: '\\phi' },
      { keys: 'omega', shows: '\\omega', name: 'omega', expect: '\\omega' },
      { keys: 'Omega', shows: '\\Omega', name: 'Omega', expect: '\\Omega' },
    ],
  },
  {
    title: 'Sets and logic',
    entries: [
      { keys: 'in', shows: 'x\\in', name: 'Is in', before: 'x', expect: '\\in' },
      { keys: '!in', shows: '\\notin', name: 'Is not in', expect: '\\notin' },
      { keys: 'RR', shows: '\\mathbb{R}', name: 'Real numbers', expect: 'R' },
      { keys: 'ZZ', shows: '\\mathbb{Z}', name: 'Integers', expect: 'Z' },
      { keys: 'NN', shows: '\\mathbb{N}', name: 'Natural numbers', expect: 'N' },
      { keys: 'QQ', shows: '\\mathbb{Q}', name: 'Rationals', expect: 'Q' },
      { keys: 'uu', shows: '\\cup', name: 'Union', expect: '\\cup' },
      { keys: 'nn', shows: '\\cap', name: 'Intersection', expect: '\\cap' },
      { keys: 'sub', shows: '\\subset', name: 'Subset', expect: '\\subset' },
      { keys: 'sube', shows: '\\subseteq', name: 'Subset or equal', expect: '\\subseteq' },
      { keys: 'AA', shows: '\\forall', name: 'For all', expect: '\\forall' },
      { keys: 'EE', shows: '\\exists', name: 'There exists', expect: '\\exists' },
    ],
  },
]

/** Keys that move around inside a function rather than turn into a symbol. */
export const MATH_KEYS: Array<{ keys: string; does: string }> = [
  { keys: '→', does: 'Leave an exponent, fraction or root' },
  { keys: 'Tab', does: 'Jump to the next empty box' },
  { keys: '(', does: 'Brackets close themselves' },
  { keys: 'Enter', does: 'Place the function' },
  { keys: 'Esc', does: 'Cancel' },
]
