// The content of the TeX math help (S13, FR-MD-09). Where a section lists commands, its entries come from
// `texCommands.ts`, the list the autocomplete uses, so the help and the list cannot drift apart. A unit
// test typesets every entry with MathJax.

import { previewTex, TEX_COMMANDS, type TexGroup } from "../editor/texCommands";

export interface HelpEntry {
  /** What is shown in monospace, copied and inserted. */
  source: string;
  /** The TeX that is rendered (defaults to `source`). */
  tex: string;
  /** Rendered as display math. */
  display?: boolean;
  /** One line of explanation. */
  note: string;
  /** `source` is Markdown with its own delimiters (`$x$`): inserted as it is, never wrapped. */
  markdown?: boolean;
  /** Nothing to render (a rule of the Markdown syntax). */
  textOnly?: boolean;
}

export interface HelpSection {
  id: string;
  title: string;
  /** A sentence above the entries. */
  intro?: string;
  entries: HelpEntry[];
}

const e = (source: string, note: string, extra: Partial<HelpEntry> = {}): HelpEntry => ({ source, tex: source, note, ...extra });

/** The entries of a command group, from the shared list. */
function fromGroup(group: TexGroup, filter: (name: string) => boolean = () => true): HelpEntry[] {
  return TEX_COMMANDS.filter((c) => c.group === group && filter(c.name)).map((c) => ({
    source: previewTex(c),
    tex: previewTex(c),
    note: c.desc,
  }));
}

export const MATH_HELP: readonly HelpSection[] = [
  {
    id: "writing",
    title: "Writing math",
    intro: "Formulas are written in TeX between dollar signs. Source mode shows the TeX; Rendered and Split show the result.",
    entries: [
      e("$a^2 + b^2 = c^2$", "Inline math: one dollar sign on each side, inside a sentence.", { tex: "a^2 + b^2 = c^2", markdown: true }),
      e("$$\n\\int_0^1 x\\,dx = \\frac{1}{2}\n$$", "Display math: double dollar signs, on lines of their own; centred, in a larger size.", {
        tex: "\\int_0^1 x\\,dx = \\frac{1}{2}",
        display: true,
        markdown: true,
      }),
      e("```math\n\\sqrt{2}\n```", "A fenced block with the language math is display math too (GitHub's syntax).", { tex: "\\sqrt{2}", display: true, markdown: true }),
      e("It costs $5 and $10.", "No space after the opening and before the closing dollar, and no digit right after the closing one: money amounts stay text.", {
        markdown: true,
        textOnly: true,
      }),
      e("\\$", "A backslash before a dollar sign makes it a literal dollar, in text and inside math.", { tex: "\\$5", markdown: true }),
    ],
  },
  {
    id: "scripts",
    title: "Superscripts and subscripts",
    intro: "^ raises and _ lowers the next character. More than one character needs braces.",
    entries: [
      e("x^2", "Superscript."),
      e("x_i", "Subscript."),
      e("x^{10}", "Braces group several characters: x^10 would raise only the 1."),
      e("x_i^2", "Subscript and superscript together."),
      e("a_{i,j}", "A subscript of several characters."),
      e("e^{-x^2}", "Scripts can nest."),
      e("f'(x)", "A prime is an apostrophe."),
    ],
  },
  {
    id: "fractions",
    title: "Fractions and binomials",
    entries: [
      e("\\frac{a}{b}", "Fraction: numerator, then denominator."),
      e("\\dfrac{a}{b}", "Fraction in display size, also inline."),
      e("\\tfrac{1}{2}", "Small fraction, also in display math."),
      e("\\frac{1}{1 + \\frac{1}{x}}", "Fractions nest."),
      e("\\binom{n}{k}", "Binomial coefficient."),
      e("a / b", "A slash is an ordinary character."),
    ],
  },
  {
    id: "roots",
    title: "Roots",
    entries: [e("\\sqrt{x}", "Square root."), e("\\sqrt[3]{x}", "Other roots: the index in square brackets."), e("\\sqrt{x^2 + y^2}", "The root grows with its content.")],
  },
  {
    id: "greek",
    title: "Greek letters",
    intro: "Small letters by their name, capitals with a capital first letter. Capitals that look like Latin letters (A, B, E, …) are typed as Latin letters.",
    entries: fromGroup("Greek letters"),
  },
  {
    id: "operators",
    title: "Operators and relations",
    entries: [...fromGroup("Binary operators"), ...fromGroup("Relations"), e("\\not\\subset", "\\not before a relation negates it.")],
  },
  {
    id: "arrows",
    title: "Arrows",
    entries: fromGroup("Arrows"),
  },
  {
    id: "bigops",
    title: "Sums, integrals and limits",
    intro: "Limits go in _ and ^. In display math they are set below and above the operator; inline, beside it.",
    entries: [
      e("\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}", "Sum with limits.", { display: true }),
      e("\\prod_{i=1}^{n} x_i", "Product."),
      e("\\int_a^b f(x)\\,dx", "Integral; \\, puts a thin space before dx."),
      e("\\iint_D f\\,dA", "Double integral."),
      e("\\oint_C \\vec{F} \\cdot d\\vec{r}", "Contour integral."),
      e("\\lim_{x \\to \\infty} \\frac{1}{x} = 0", "Limit.", { display: true }),
      e("\\sum\\limits_{i=1}^{n}", "\\limits sets the limits above and below, also inline."),
      e("\\max_{x \\in A} f(x)", "Maximum, minimum, supremum and infimum take limits the same way."),
      ...fromGroup("Big operators", (n) => !["\\sum", "\\prod", "\\int", "\\lim", "\\limits"].includes(n)),
    ],
  },
  {
    id: "brackets",
    title: "Brackets",
    intro: "( ) and [ ] are typed as they are. Curly braces need a backslash, because plain braces group.",
    entries: [
      e("(a + b)", "Parentheses and square brackets need nothing special."),
      e("\\{ 1, 2, 3 \\}", "Curly braces: \\{ and \\}."),
      e("\\left( \\frac{a}{b} \\right)", "\\left and \\right grow the brackets to fit their content."),
      e("\\left\\{ x \\mid x > 0 \\right\\}", "Works with any bracket, also braces."),
      e("\\left. \\frac{df}{dx} \\right|_{x=0}", "\\left. is an invisible bracket, for one-sided pairs."),
      e("\\big( \\Big( \\bigg( \\Bigg(", "Fixed sizes, bigger at each step."),
      ...fromGroup("Delimiters", (n) => !["\\left", "\\right", "\\big", "\\Big", "\\bigg", "\\lbrace", "\\rbrace"].includes(n)),
    ],
  },
  {
    id: "functions",
    title: "Functions",
    intro: "Function names are upright. Typing sin without the backslash gives the italic letters s, i, n.",
    entries: [...fromGroup("Functions"), e("\\sin^2 x + \\cos^2 x = 1", "Powers go on the function name.")],
  },
  {
    id: "accents",
    title: "Accents",
    entries: fromGroup("Accents"),
  },
  {
    id: "fonts",
    title: "Fonts",
    entries: [...fromGroup("Fonts"), e("\\mathbb{N}, \\mathbb{Z}, \\mathbb{Q}, \\mathbb{R}, \\mathbb{C}", "The number sets.")],
  },
  {
    id: "matrices",
    title: "Matrices",
    intro: "& separates the columns, \\\\ ends a row. The environment's name sets the brackets.",
    entries: [
      ...fromGroup("Environments", (n) => /matrix/.test(n)),
      e("\\begin{pmatrix} 1 & \\cdots & n \\\\ \\vdots & \\ddots & \\vdots \\\\ 1 & \\cdots & n \\end{pmatrix}", "Dots fill the gaps of a large matrix.", { display: true }),
    ],
  },
  {
    id: "cases",
    title: "Cases",
    entries: [
      e("|x| = \\begin{cases} x & x \\ge 0 \\\\ -x & x < 0 \\end{cases}", "Piecewise definition: value & condition, one case per row.", { display: true }),
      e("f(n) = \\begin{cases} n/2 & \\text{if } n \\text{ is even} \\\\ 3n+1 & \\text{otherwise} \\end{cases}", "Words in conditions go in \\text.", { display: true }),
    ],
  },
  {
    id: "aligned",
    title: "Aligned equations",
    intro: "& marks the point the lines align at (usually before =), \\\\ ends a line.",
    entries: [
      e("\\begin{aligned} (a+b)^2 &= (a+b)(a+b) \\\\ &= a^2 + 2ab + b^2 \\end{aligned}", "Equations aligned at =.", { display: true }),
      e("\\begin{gathered} x = 1 \\\\ y = 2 \\end{gathered}", "Several centred equations, without alignment.", { display: true }),
      e("\\begin{array}{lcr} a & b & c \\\\ 10 & 20 & 30 \\end{array}", "A table: l, c, r set each column's alignment.", { display: true }),
      e("E = mc^2 \\tag{1}", "A label to the right of a display formula.", { display: true }),
    ],
  },
  {
    id: "spacing",
    title: "Spacing",
    intro: "Spaces in the TeX are ignored: TeX sets the spacing itself. These commands add space on purpose.",
    entries: [...fromGroup("Spacing"), ...fromGroup("Dots")],
  },
  {
    id: "text",
    title: "Text inside math",
    entries: [
      e("x > 0 \\text{ for all } x \\in A", "\\text gives normal text; the spaces inside it count."),
      e("\\text{area} = \\pi r^2", "Words in math without \\text become italic letters with odd spacing."),
      e("\\mathrm{d}x", "\\mathrm sets letters upright without making them text."),
      e("\\text{the value is $x$}", "Math inside \\text goes between dollar signs again."),
    ],
  },
  {
    id: "symbols",
    title: "Other symbols",
    entries: fromGroup("Symbols"),
  },
  {
    id: "structures",
    title: "More structures",
    entries: fromGroup("Structures", (n) => !["\\frac", "\\dfrac", "\\tfrac", "\\sqrt", "\\binom"].includes(n)),
  },
  {
    id: "mistakes",
    title: "Common mistakes",
    entries: [
      e("\\frac{a}{b}", "Every { needs its }: \\frac{a}{b is an error, shown as the source in a red box."),
      e("a \\cdot b", "Use \\cdot or \\times for multiplication, not *: a * b gives a star."),
      e("\\{ a, b \\}", "Plain braces only group and are not shown: write \\{ and \\} for a set."),
      e("x^{2n}", "Without braces only the first character is raised: x^2n is x squared times n."),
      e("\\sin x", "Function names need the backslash: sin x is three italic letters."),
      e("\\%", "% starts a comment in TeX: write \\% for a percent sign."),
      e("a \\quad b", "Spaces in the TeX do nothing: use \\quad, \\; or \\, for space."),
    ],
  },
];

/** A section's entries that match `query` in their source or explanation (case ignored); all of them for an empty query. */
export function filterHelp(query: string, sections: readonly HelpSection[] = MATH_HELP): HelpSection[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...sections];
  const out: HelpSection[] = [];
  for (const s of sections) {
    const titleHit = s.title.toLowerCase().includes(q);
    const entries = titleHit ? s.entries : s.entries.filter((x) => x.source.toLowerCase().includes(q) || x.note.toLowerCase().includes(q));
    if (entries.length) out.push({ ...s, entries });
  }
  return out;
}
