// The common TeX math commands (S13, FR-MD-08, FR-MD-09): one list for the autocomplete (mathCompletion.ts)
// and the help panel (ui/mathHelpContent.ts), so the two cannot drift apart. A unit test typesets every
// entry with MathJax.
//
// Snippets use CodeMirror's syntax: `${name}` is a field that Tab and Shift+Tab move between.

export type TexGroup =
  | "Greek letters"
  | "Binary operators"
  | "Relations"
  | "Arrows"
  | "Big operators"
  | "Functions"
  | "Accents"
  | "Fonts"
  | "Delimiters"
  | "Structures"
  | "Environments"
  | "Spacing"
  | "Dots"
  | "Symbols";

export interface TexCommand {
  /** What the list shows and the prefix is matched against: `\alpha`, `\frac`, `\begin{pmatrix}`. */
  name: string;
  group: TexGroup;
  /** One line. */
  desc: string;
  /** What is inserted (a CodeMirror snippet); without it, the name. */
  snippet?: string;
  /** The single-line form of an environment's snippet, for inline math (`$…$` cannot span lines). */
  inline?: string;
  /** TeX for the rendered preview; without it, the name itself. */
  example?: string;
  /** Commonly used: ranked before the rest of the matches. */
  common?: boolean;
  /** Other words the entry is found by (an environment by its own name: `pmatrix`). */
  keys?: string[];
}

const list: TexCommand[] = [];

function add(group: TexGroup, entries: [name: string, desc: string, extra?: Partial<TexCommand>][]): void {
  for (const [name, desc, extra] of entries) list.push({ name, group, desc, ...extra });
}

const C = { common: true };

add("Greek letters", [
  ["\\alpha", "Greek small letter alpha", C],
  ["\\beta", "Greek small letter beta", C],
  ["\\gamma", "Greek small letter gamma", C],
  ["\\delta", "Greek small letter delta", C],
  ["\\epsilon", "Greek small letter epsilon", C],
  ["\\varepsilon", "Greek epsilon, variant form"],
  ["\\zeta", "Greek small letter zeta"],
  ["\\eta", "Greek small letter eta"],
  ["\\theta", "Greek small letter theta", C],
  ["\\vartheta", "Greek theta, variant form"],
  ["\\iota", "Greek small letter iota"],
  ["\\kappa", "Greek small letter kappa"],
  ["\\lambda", "Greek small letter lambda", C],
  ["\\mu", "Greek small letter mu", C],
  ["\\nu", "Greek small letter nu"],
  ["\\xi", "Greek small letter xi"],
  ["\\pi", "Greek small letter pi", C],
  ["\\varpi", "Greek pi, variant form"],
  ["\\rho", "Greek small letter rho"],
  ["\\varrho", "Greek rho, variant form"],
  ["\\sigma", "Greek small letter sigma", C],
  ["\\varsigma", "Greek final sigma"],
  ["\\tau", "Greek small letter tau"],
  ["\\upsilon", "Greek small letter upsilon"],
  ["\\phi", "Greek small letter phi", C],
  ["\\varphi", "Greek phi, variant form"],
  ["\\chi", "Greek small letter chi"],
  ["\\psi", "Greek small letter psi"],
  ["\\omega", "Greek small letter omega", C],
  ["\\Gamma", "Greek capital letter gamma"],
  ["\\Delta", "Greek capital letter delta", C],
  ["\\Theta", "Greek capital letter theta"],
  ["\\Lambda", "Greek capital letter lambda"],
  ["\\Xi", "Greek capital letter xi"],
  ["\\Pi", "Greek capital letter pi"],
  ["\\Sigma", "Greek capital letter sigma", C],
  ["\\Upsilon", "Greek capital letter upsilon"],
  ["\\Phi", "Greek capital letter phi"],
  ["\\Psi", "Greek capital letter psi"],
  ["\\Omega", "Greek capital letter omega", C],
]);

add("Binary operators", [
  ["\\cdot", "Multiplication dot", C],
  ["\\times", "Multiplication cross", C],
  ["\\div", "Division sign"],
  ["\\pm", "Plus or minus", C],
  ["\\mp", "Minus or plus"],
  ["\\ast", "Asterisk operator"],
  ["\\star", "Star operator"],
  ["\\circ", "Composition (ring)"],
  ["\\bullet", "Bullet operator"],
  ["\\oplus", "Circled plus (direct sum)"],
  ["\\ominus", "Circled minus"],
  ["\\otimes", "Circled times (tensor product)"],
  ["\\odot", "Circled dot"],
  ["\\cap", "Intersection", C],
  ["\\cup", "Union", C],
  ["\\setminus", "Set difference"],
  ["\\wedge", "Logical and"],
  ["\\vee", "Logical or"],
  ["\\land", "Logical and"],
  ["\\lor", "Logical or"],
  ["\\lnot", "Logical not"],
  ["\\neg", "Negation"],
  ["\\dagger", "Dagger"],
  ["\\mod", "Modulo with spacing", { snippet: "\\mod{${m}}", example: "a \\mod{n}" }],
  ["\\bmod", "Binary modulo", { example: "a \\bmod n" }],
  ["\\pmod", "Modulo in parentheses", { snippet: "\\pmod{${m}}", example: "a \\equiv b \\pmod{n}" }],
]);

add("Relations", [
  ["\\le", "Less than or equal", C],
  ["\\leq", "Less than or equal", C],
  ["\\ge", "Greater than or equal", C],
  ["\\geq", "Greater than or equal", C],
  ["\\neq", "Not equal", C],
  ["\\ne", "Not equal"],
  ["\\approx", "Approximately equal", C],
  ["\\equiv", "Identical to, congruent", C],
  ["\\sim", "Similar to"],
  ["\\simeq", "Asymptotically equal"],
  ["\\cong", "Congruent (isomorphic)"],
  ["\\propto", "Proportional to"],
  ["\\ll", "Much less than"],
  ["\\gg", "Much greater than"],
  ["\\prec", "Precedes"],
  ["\\succ", "Succeeds"],
  ["\\in", "Element of", C],
  ["\\notin", "Not an element of"],
  ["\\ni", "Contains as member"],
  ["\\subset", "Subset of", C],
  ["\\subseteq", "Subset of or equal to", C],
  ["\\supset", "Superset of"],
  ["\\supseteq", "Superset of or equal to"],
  ["\\mid", "Divides, such that"],
  ["\\parallel", "Parallel to"],
  ["\\perp", "Perpendicular to"],
  ["\\models", "Models"],
  ["\\vdash", "Proves (turnstile)"],
  ["\\coloneqq", "Defined as (colon equals)"],
  ["\\doteq", "Approaches the limit"],
]);

add("Arrows", [
  ["\\to", "Right arrow (maps to, tends to)", C],
  ["\\rightarrow", "Right arrow", C],
  ["\\leftarrow", "Left arrow"],
  ["\\gets", "Left arrow (assignment)"],
  ["\\leftrightarrow", "Left and right arrow"],
  ["\\Rightarrow", "Implies", C],
  ["\\Leftarrow", "Is implied by"],
  ["\\Leftrightarrow", "If and only if", C],
  ["\\implies", "Implies, with spacing"],
  ["\\iff", "If and only if, with spacing"],
  ["\\mapsto", "Maps to", C],
  ["\\longrightarrow", "Long right arrow"],
  ["\\longleftarrow", "Long left arrow"],
  ["\\longmapsto", "Long maps-to arrow"],
  ["\\Longrightarrow", "Long double right arrow"],
  ["\\uparrow", "Up arrow"],
  ["\\downarrow", "Down arrow"],
  ["\\updownarrow", "Up and down arrow"],
  ["\\nearrow", "North-east arrow"],
  ["\\searrow", "South-east arrow"],
  ["\\hookrightarrow", "Hooked right arrow (inclusion)"],
  ["\\rightleftharpoons", "Equilibrium harpoons"],
  ["\\xrightarrow", "Extensible right arrow with a label", { snippet: "\\xrightarrow{${label}}", example: "A \\xrightarrow{f} B" }],
  ["\\xleftarrow", "Extensible left arrow with a label", { snippet: "\\xleftarrow{${label}}", example: "A \\xleftarrow{g} B" }],
]);

add("Big operators", [
  ["\\sum", "Sum", { ...C, snippet: "\\sum_{${i=1}}^{${n}}", example: "\\sum_{i=1}^{n} i" }],
  ["\\prod", "Product", { ...C, snippet: "\\prod_{${i=1}}^{${n}}", example: "\\prod_{i=1}^{n} x_i" }],
  ["\\coprod", "Coproduct"],
  ["\\int", "Integral", { ...C, snippet: "\\int_{${a}}^{${b}}", example: "\\int_a^b f(x)\\,dx" }],
  ["\\iint", "Double integral"],
  ["\\iiint", "Triple integral"],
  ["\\oint", "Contour integral"],
  ["\\lim", "Limit", { ...C, snippet: "\\lim_{${x \\to 0}}", example: "\\lim_{x \\to 0} f(x)" }],
  ["\\limsup", "Limit superior"],
  ["\\liminf", "Limit inferior"],
  ["\\sup", "Supremum"],
  ["\\inf", "Infimum"],
  ["\\max", "Maximum", C],
  ["\\min", "Minimum", C],
  ["\\bigcup", "Big union", { example: "\\bigcup_{i} A_i" }],
  ["\\bigcap", "Big intersection", { example: "\\bigcap_{i} A_i" }],
  ["\\bigoplus", "Big direct sum"],
  ["\\bigotimes", "Big tensor product"],
  ["\\bigvee", "Big logical or"],
  ["\\bigwedge", "Big logical and"],
  ["\\limits", "Puts limits above and below an operator", { example: "\\int\\limits_0^1" }],
]);

add("Functions", [
  ["\\sin", "Sine", C],
  ["\\cos", "Cosine", C],
  ["\\tan", "Tangent", C],
  ["\\cot", "Cotangent"],
  ["\\sec", "Secant"],
  ["\\csc", "Cosecant"],
  ["\\arcsin", "Arc sine"],
  ["\\arccos", "Arc cosine"],
  ["\\arctan", "Arc tangent"],
  ["\\sinh", "Hyperbolic sine"],
  ["\\cosh", "Hyperbolic cosine"],
  ["\\tanh", "Hyperbolic tangent"],
  ["\\log", "Logarithm", C],
  ["\\ln", "Natural logarithm", C],
  ["\\lg", "Logarithm base 10"],
  ["\\exp", "Exponential", C],
  ["\\det", "Determinant"],
  ["\\dim", "Dimension"],
  ["\\ker", "Kernel"],
  ["\\deg", "Degree"],
  ["\\gcd", "Greatest common divisor"],
  ["\\arg", "Argument"],
  ["\\Pr", "Probability"],
  ["\\operatorname", "A function name of your own", { snippet: "\\operatorname{${name}}", example: "\\operatorname{rank}(A)" }],
]);

add("Accents", [
  ["\\hat", "Hat accent", { ...C, snippet: "\\hat{${x}}", example: "\\hat{x}" }],
  ["\\widehat", "Wide hat", { snippet: "\\widehat{${xy}}", example: "\\widehat{xyz}" }],
  ["\\bar", "Bar accent (mean)", { ...C, snippet: "\\bar{${x}}", example: "\\bar{x}" }],
  ["\\vec", "Vector arrow", { ...C, snippet: "\\vec{${v}}", example: "\\vec{v}" }],
  ["\\dot", "Dot accent (time derivative)", { snippet: "\\dot{${x}}", example: "\\dot{x}" }],
  ["\\ddot", "Double dot accent", { snippet: "\\ddot{${x}}", example: "\\ddot{x}" }],
  ["\\tilde", "Tilde accent", { snippet: "\\tilde{${x}}", example: "\\tilde{x}" }],
  ["\\widetilde", "Wide tilde", { snippet: "\\widetilde{${xy}}", example: "\\widetilde{xyz}" }],
  ["\\acute", "Acute accent", { snippet: "\\acute{${x}}", example: "\\acute{x}" }],
  ["\\grave", "Grave accent", { snippet: "\\grave{${x}}", example: "\\grave{x}" }],
  ["\\breve", "Breve accent", { snippet: "\\breve{${x}}", example: "\\breve{x}" }],
  ["\\check", "Check accent", { snippet: "\\check{${x}}", example: "\\check{x}" }],
  ["\\mathring", "Ring accent", { snippet: "\\mathring{${x}}", example: "\\mathring{A}" }],
  ["\\overrightarrow", "Arrow over an expression", { snippet: "\\overrightarrow{${AB}}", example: "\\overrightarrow{AB}" }],
  ["\\prime", "Prime", { example: "f^\\prime" }],
]);

add("Fonts", [
  ["\\mathbb", "Blackboard bold (number sets)", { ...C, snippet: "\\mathbb{${R}}", example: "\\mathbb{R}" }],
  ["\\mathbf", "Bold", { ...C, snippet: "\\mathbf{${x}}", example: "\\mathbf{x}" }],
  ["\\boldsymbol", "Bold, also Greek letters", { snippet: "\\boldsymbol{${\\alpha}}", example: "\\boldsymbol{\\alpha}" }],
  ["\\mathcal", "Calligraphic", { ...C, snippet: "\\mathcal{${L}}", example: "\\mathcal{L}" }],
  ["\\mathscr", "Script", { snippet: "\\mathscr{${F}}", example: "\\mathscr{F}" }],
  ["\\mathfrak", "Fraktur", { snippet: "\\mathfrak{${g}}", example: "\\mathfrak{g}" }],
  ["\\mathrm", "Upright (roman)", { ...C, snippet: "\\mathrm{${d}}", example: "\\mathrm{d}x" }],
  ["\\mathit", "Italic", { snippet: "\\mathit{${text}}", example: "\\mathit{diff}" }],
  ["\\mathsf", "Sans serif", { snippet: "\\mathsf{${A}}", example: "\\mathsf{A}" }],
  ["\\mathtt", "Monospace", { snippet: "\\mathtt{${x}}", example: "\\mathtt{x}" }],
  ["\\text", "Normal text inside math", { ...C, snippet: "\\text{${text}}", example: "x \\text{ if } x > 0" }],
  ["\\textbf", "Bold text inside math", { snippet: "\\textbf{${text}}", example: "\\textbf{bold}" }],
  ["\\textit", "Italic text inside math", { snippet: "\\textit{${text}}", example: "\\textit{italic}" }],
]);

add("Delimiters", [
  ["\\left", "Grows the next delimiter with its content", { ...C, snippet: "\\left( ${} \\right)", example: "\\left( \\frac{a}{b} \\right)" }],
  ["\\right", "Closes a \\left delimiter", { example: "\\left[ x \\right]" }],
  ["\\middle", "A growing delimiter between \\left and \\right", { example: "\\left\\{ x \\middle| x > 0 \\right\\}" }],
  ["\\big", "Bigger delimiter", { example: "\\big( x \\big)" }],
  ["\\Big", "Even bigger delimiter", { example: "\\Big( x \\Big)" }],
  ["\\bigg", "Very big delimiter", { example: "\\bigg( x \\bigg)" }],
  ["\\langle", "Left angle bracket", { example: "\\langle x, y \\rangle" }],
  ["\\rangle", "Right angle bracket", { example: "\\langle x, y \\rangle" }],
  ["\\lfloor", "Left floor", { example: "\\lfloor x \\rfloor" }],
  ["\\rfloor", "Right floor", { example: "\\lfloor x \\rfloor" }],
  ["\\lceil", "Left ceiling", { example: "\\lceil x \\rceil" }],
  ["\\rceil", "Right ceiling", { example: "\\lceil x \\rceil" }],
  ["\\lvert", "Left vertical bar (absolute value)", { example: "\\lvert x \\rvert" }],
  ["\\rvert", "Right vertical bar", { example: "\\lvert x \\rvert" }],
  ["\\lVert", "Left double bar (norm)", { example: "\\lVert x \\rVert" }],
  ["\\rVert", "Right double bar", { example: "\\lVert x \\rVert" }],
  ["\\vert", "Vertical bar"],
  ["\\Vert", "Double vertical bar"],
  ["\\lbrace", "Left curly brace", { example: "\\lbrace a, b \\rbrace" }],
  ["\\rbrace", "Right curly brace", { example: "\\lbrace a, b \\rbrace" }],
]);

add("Structures", [
  ["\\frac", "Fraction", { ...C, snippet: "\\frac{${numerator}}{${denominator}}", example: "\\frac{a}{b}" }],
  ["\\dfrac", "Fraction in display size", { snippet: "\\dfrac{${numerator}}{${denominator}}", example: "\\dfrac{a}{b}" }],
  ["\\tfrac", "Fraction in text size", { snippet: "\\tfrac{${numerator}}{${denominator}}", example: "\\tfrac{a}{b}" }],
  ["\\cfrac", "Continued fraction", { snippet: "\\cfrac{${numerator}}{${denominator}}", example: "\\cfrac{1}{1 + \\cfrac{1}{x}}" }],
  ["\\sqrt", "Square root (or nth root with [n])", { ...C, snippet: "\\sqrt{${x}}", example: "\\sqrt{x} \\quad \\sqrt[3]{x}" }],
  ["\\binom", "Binomial coefficient", { ...C, snippet: "\\binom{${n}}{${k}}", example: "\\binom{n}{k}" }],
  ["\\overline", "Line over an expression", { snippet: "\\overline{${z}}", example: "\\overline{z + w}" }],
  ["\\underline", "Line under an expression", { snippet: "\\underline{${x}}", example: "\\underline{x}" }],
  ["\\overbrace", "Brace over an expression, with a label", { snippet: "\\overbrace{${a + b}}^{${label}}", example: "\\overbrace{a + b}^{n}" }],
  ["\\underbrace", "Brace under an expression, with a label", { snippet: "\\underbrace{${a + b}}_{${label}}", example: "\\underbrace{a + \\cdots + a}_{n}" }],
  ["\\overset", "Puts a symbol over another", { snippet: "\\overset{${top}}{${base}}", example: "\\overset{!}{=}" }],
  ["\\underset", "Puts a symbol under another", { snippet: "\\underset{${bottom}}{${base}}", example: "\\underset{x}{\\arg\\max}" }],
  ["\\stackrel", "Stacks a symbol over a relation", { snippet: "\\stackrel{${top}}{${base}}", example: "\\stackrel{\\text{def}}{=}" }],
  ["\\substack", "Several lines under a big operator", { snippet: "\\substack{${i < n} \\\\ ${j < m}}", example: "\\sum_{\\substack{i<n \\\\ j<m}} a_{ij}" }],
  ["\\cancel", "Strikes out an expression (cancel)", { snippet: "\\cancel{${x}}", example: "\\frac{\\cancel{x}y}{\\cancel{x}}" }],
  ["\\boxed", "Draws a box around an expression", { snippet: "\\boxed{${x}}", example: "\\boxed{E = mc^2}" }],
  ["\\color", "Colours the rest of the group", { snippet: "{\\color{${red}} ${x}}", example: "{\\color{red} x} + y" }],
  ["\\tag", "Puts a label to the right of a display formula", { snippet: "\\tag{${1}}", example: "E = mc^2 \\tag{1}" }],
]);

/** An environment: the multi-line snippet for block math, the one-line form for inline math. */
function env(name: string, desc: string, example: string, extra: Partial<TexCommand> = {}): [string, string, Partial<TexCommand>] {
  return [
    `\\begin{${name}}`,
    desc,
    {
      snippet: `\\begin{${name}}\n\t\${}\n\\end{${name}}`,
      inline: `\\begin{${name}} \${} \\end{${name}}`,
      example,
      keys: [name],
      ...extra,
    },
  ];
}

add("Environments", [
  env("pmatrix", "Matrix in parentheses", "\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}", C),
  env("bmatrix", "Matrix in square brackets", "\\begin{bmatrix} a & b \\\\ c & d \\end{bmatrix}", C),
  env("vmatrix", "Determinant (vertical bars)", "\\begin{vmatrix} a & b \\\\ c & d \\end{vmatrix}"),
  env("Vmatrix", "Matrix in double bars", "\\begin{Vmatrix} a & b \\\\ c & d \\end{Vmatrix}"),
  env("Bmatrix", "Matrix in curly braces", "\\begin{Bmatrix} a & b \\\\ c & d \\end{Bmatrix}"),
  env("matrix", "Matrix without brackets", "\\begin{matrix} a & b \\\\ c & d \\end{matrix}"),
  env("smallmatrix", "Small matrix for inline math", "\\left(\\begin{smallmatrix} a & b \\\\ c & d \\end{smallmatrix}\\right)"),
  env("cases", "Cases (piecewise definition)", "f(x) = \\begin{cases} 1 & x > 0 \\\\ 0 & \\text{otherwise} \\end{cases}", C),
  env("aligned", "Equations aligned at &", "\\begin{aligned} a &= b + c \\\\ &= d \\end{aligned}", C),
  env("gathered", "Centred equations, one per line", "\\begin{gathered} a = b \\\\ c = d \\end{gathered}"),
  env("array", "Table with column alignment", "\\begin{array}{lr} a & b \\\\ c & d \\end{array}", {
    snippet: "\\begin{array}{${cc}}\n\t${}\n\\end{array}",
    inline: "\\begin{array}{${cc}} ${} \\end{array}",
  }),
  env("split", "One equation split over lines", "\\begin{split} a &= b \\\\ &= c \\end{split}"),
]);

add("Spacing", [
  ["\\,", "Thin space", { example: "a\\,b" }],
  ["\\:", "Medium space", { example: "a\\:b" }],
  ["\\;", "Thick space", { example: "a\\;b" }],
  ["\\!", "Negative thin space", { example: "a\\!b" }],
  ["\\quad", "Space as wide as the font size", { ...C, example: "a \\quad b" }],
  ["\\qquad", "Twice a quad", { example: "a \\qquad b" }],
  ["\\hspace", "Space of a given width", { snippet: "\\hspace{${1em}}", example: "a \\hspace{1em} b" }],
  ["\\phantom", "Invisible space as big as its content", { snippet: "\\phantom{${x}}", example: "a \\phantom{xx} b" }],
]);

add("Dots", [
  ["\\ldots", "Dots on the baseline", { ...C, example: "1, 2, \\ldots, n" }],
  ["\\cdots", "Dots at the centre", { ...C, example: "a_1 + \\cdots + a_n" }],
  ["\\vdots", "Vertical dots"],
  ["\\ddots", "Diagonal dots"],
  ["\\dots", "Dots, placed by context", { example: "1, \\dots, n" }],
]);

add("Symbols", [
  ["\\infty", "Infinity", C],
  ["\\partial", "Partial derivative", C],
  ["\\nabla", "Nabla (gradient)", C],
  ["\\forall", "For all", C],
  ["\\exists", "There exists", C],
  ["\\nexists", "There does not exist"],
  ["\\emptyset", "Empty set"],
  ["\\varnothing", "Empty set, variant form"],
  ["\\aleph", "Aleph (cardinality)"],
  ["\\hbar", "Reduced Planck constant"],
  ["\\ell", "Script small l"],
  ["\\Re", "Real part"],
  ["\\Im", "Imaginary part"],
  ["\\angle", "Angle"],
  ["\\triangle", "Triangle"],
  ["\\top", "Top (true)"],
  ["\\bot", "Bottom (false)"],
  ["\\therefore", "Therefore"],
  ["\\because", "Because"],
  ["\\checkmark", "Check mark"],
  ["\\$", "Dollar sign inside math", { example: "\\$5" }],
  ["\\%", "Percent sign inside math", { example: "50\\%" }],
  ["\\{", "Literal curly brace (left)", { example: "\\{ 1, 2 \\}" }],
  ["\\}", "Literal curly brace (right)", { example: "\\{ 1, 2 \\}" }],
  ["\\backslash", "Backslash"],
]);

/** Every command, in the order of the list above (grouped). */
export const TEX_COMMANDS: readonly TexCommand[] = list;

/** The TeX of a command's rendered preview. */
export function previewTex(c: TexCommand): string {
  return c.example ?? c.name;
}

/** A command by name (`\frac`, `\begin{pmatrix}`). */
export function texCommand(name: string): TexCommand | undefined {
  return list.find((c) => c.name === name);
}
