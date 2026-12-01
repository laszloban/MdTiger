import { ensureSyntaxTree } from "@codemirror/language";
import { EditorSelection, type EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { TaskMemory } from "../render/tasks";
import { createEditorState } from "./createEditor";
import {
  codeBlocker,
  codeContext,
  type FormatCommand,
  formatStateAt,
  insertLink,
  insertRule,
  setHeading,
  toggleBold,
  toggleCodeBlock,
  toggleInlineCode,
  toggleItalic,
  toggleList,
  toggleQuote,
  toggleStrike,
  toggleTask,
} from "./formatting";

/** `{a}` is a selected range, `|` a cursor (several allowed). */
function make(spec: string): EditorState {
  let text = "";
  const ranges: { a: number; b: number }[] = [];
  let open = -1;
  for (const ch of spec) {
    if (ch === "{") open = text.length;
    else if (ch === "}") {
      ranges.push({ a: open, b: text.length });
      open = -1;
    } else if (ch === "|") ranges.push({ a: text.length, b: text.length });
    else text += ch;
  }
  let state = createEditorState(text, "\n");
  if (ranges.length) state = state.update({ selection: EditorSelection.create(ranges.map((r) => EditorSelection.range(r.a, r.b))) }).state;
  ensureSyntaxTree(state, state.doc.length, 5000);
  return state;
}

function show(state: EditorState): string {
  const text = state.doc.toString();
  const marks: { pos: number; s: string }[] = [];
  for (const r of state.selection.ranges) {
    if (r.empty) marks.push({ pos: r.from, s: "|" });
    else {
      marks.push({ pos: r.from, s: "{" });
      marks.push({ pos: r.to, s: "}" });
    }
  }
  let out = "";
  let last = 0;
  for (const m of marks) {
    out += text.slice(last, m.pos) + m.s;
    last = m.pos;
  }
  return out + text.slice(last);
}

function run(cmd: FormatCommand, spec: string): { out: string; state: EditorState } {
  const s = make(spec);
  const t = cmd(s);
  if (!t) return { out: show(s), state: s };
  const next = s.update(t).state;
  ensureSyntaxTree(next, next.doc.length, 5000);
  return { out: show(next), state: next };
}

const strip = (s: string) => s.replace(/[{}|]/g, "");

/** Applies twice: the result of the first run and of the second. */
function twice(cmd: FormatCommand, spec: string): [string, string] {
  const a = run(cmd, spec);
  const t = cmd(a.state);
  const b = t ? a.state.update(t).state : a.state;
  return [a.out, show(b)];
}

describe("bold, italic, strikethrough", () => {
  it("wraps a selection and toggles back exactly", () => {
    expect(twice(toggleBold, "a {word} b")).toEqual(["a **{word}** b", "a {word} b"]);
    expect(twice(toggleItalic, "a {word} b")).toEqual(["a *{word}* b", "a {word} b"]);
    expect(twice(toggleStrike, "a {word} b")).toEqual(["a ~~{word}~~ b", "a {word} b"]);
  });

  it("removes markers that are inside the selection", () => {
    expect(run(toggleBold, "a {**word**} b").out).toBe("a {word} b");
    expect(run(toggleItalic, "a {*word*} b").out).toBe("a {word} b");
    expect(run(toggleItalic, "a {_word_} b").out).toBe("a {word} b");
    expect(run(toggleBold, "a {__word__} b").out).toBe("a {word} b");
  });

  it("empty selection: inserts a pair with the cursor in the middle, and removes it again", () => {
    expect(twice(toggleBold, "a | b")).toEqual(["a **|** b", "a | b"]);
    expect(twice(toggleItalic, "a | b")).toEqual(["a *|* b", "a | b"]);
  });

  it("empty selection in a bold word: unbolds the word", () => {
    expect(run(toggleBold, "a **wo|rd** b").out).toBe("a wo|rd b");
    expect(run(toggleItalic, "a *wo|rd* b").out).toBe("a wo|rd b");
  });

  it("keeps blanks at the ends of the selection outside the markers", () => {
    expect(run(toggleBold, "a{ word } b").out).toBe("a **{word}**  b");
  });

  it("italic and bold are told apart", () => {
    // `**x**` is bold, not italic: italic wraps it further.
    expect(run(toggleItalic, "{**x**}").out).toBe("*{**x**}*");
    expect(run(toggleBold, "{*x*}").out).toBe("**{*x*}**");
    // bold + italic: each removes only its own markers
    expect(run(toggleBold, "***{x}***").out).toBe("*{x}*");
    expect(run(toggleItalic, "***{x}***").out).toBe("**{x}**");
  });

  it("applies to every selection range", () => {
    expect(run(toggleBold, "{a} b {c}").out).toBe("**{a}** b **{c}**");
    expect(twice(toggleBold, "{a} b {c}")[1]).toBe("{a} b {c}");
  });

  it("is one transaction with an isolated history step", () => {
    const s = make("a {word} b");
    const t = toggleBold(s)!;
    expect(t.userEvent).toBe("input.format");
    expect(Array.isArray(t.changes)).toBe(true);
  });
});

describe("inline code", () => {
  it("wraps and unwraps", () => {
    expect(twice(toggleInlineCode, "a {x} b")).toEqual(["a `{x}` b", "a {x} b"]);
    expect(twice(toggleInlineCode, "a | b")).toEqual(["a `|` b", "a | b"]);
  });
  it("uses a longer fence when the text contains a backtick", () => {
    expect(run(toggleInlineCode, "{a`b}").out).toBe("``{a`b}``");
    expect(twice(toggleInlineCode, "{a`b}")[1]).toBe("{a`b}");
  });
  it("pads when the text starts or ends with a backtick, and unpads", () => {
    expect(run(toggleInlineCode, "{`a}").out).toBe("`` {`a} ``");
    expect(twice(toggleInlineCode, "{`a}")[1]).toBe("{`a}");
  });
  it("removes the code of the word under the cursor", () => {
    expect(run(toggleInlineCode, "a `co|de` b").out).toBe("a co|de b");
  });
});

describe("link", () => {
  it("wraps the selection and selects the url; again unlinks", () => {
    expect(twice(insertLink, "a {word} b")).toEqual(["a [word]({url}) b", "a {word} b"]);
  });
  it("a selected URL becomes the target", () => {
    const [a, b] = twice(insertLink, "see {https://example.com} now");
    expect(a).toBe("see [|](https://example.com) now");
    expect(b).toBe("see {https://example.com} now");
  });
  it("empty selection inserts an empty link", () => {
    expect(run(insertLink, "a | b").out).toBe("a []({url}) b");
  });
});

describe("code block", () => {
  it("wraps the selected lines, cursor after the opening fence; again removes the fences", () => {
    const [a, b] = twice(toggleCodeBlock, "a\n{b\nc}\nd");
    expect(a).toBe("a\n```|\nb\nc\n```\nd");
    expect(strip(b)).toBe("a\nb\nc\nd");
  });
  it("wraps the line of an empty selection", () => {
    expect(run(toggleCodeBlock, "a|b").out).toBe("```|\nab\n```");
    expect(strip(twice(toggleCodeBlock, "ab|")[1])).toBe("ab");
  });
  it("an empty line becomes an empty block, and back", () => {
    expect(run(toggleCodeBlock, "|").out).toBe("```|\n\n```");
    expect(strip(twice(toggleCodeBlock, "|")[1])).toBe("");
  });
  it("removes the fences when the cursor is inside a block (with a language)", () => {
    expect(run(toggleCodeBlock, "x\n```js\nco|de\n```\ny").out).toBe("x\nco|de\ny");
  });
});

describe("headings", () => {
  it("sets a level, and the same level again removes it", () => {
    expect(twice(setHeading(2), "ab|c")).toEqual(["## ab|c", "ab|c"]);
  });
  it("changes the level and strips with level 0", () => {
    expect(run(setHeading(3), "## ab|c").out).toBe("### ab|c");
    expect(run(setHeading(0), "### ab|c").out).toBe("ab|c");
  });
  it("works on several lines, skipping blank ones", () => {
    expect(run(setHeading(1), "{a\n\nb}").out).toBe("{# a\n\n# b}");
    expect(twice(setHeading(1), "{a\n\nb}")[1]).toBe("{a\n\nb}");
  });
  it("leaves code blocks and front matter alone", () => {
    expect(run(setHeading(1), "```\nco|de\n```").out).toBe("```\nco|de\n```");
    expect(run(setHeading(1), "---\ntit|le: x\n---\n").out).toBe("---\ntit|le: x\n---\n");
  });
  it("works on an empty line", () => {
    expect(run(setHeading(2), "|").out).toBe("## |");
  });
});

describe("lists", () => {
  it("bullet: toggles", () => {
    expect(twice(toggleList("bullet"), "{a\nb}")).toEqual(["{- a\n- b}", "{a\nb}"]);
  });
  it("bullet: converts numbered and task lines", () => {
    expect(run(toggleList("bullet"), "{1. a\n2. b}").out).toBe("{- a\n- b}");
    expect(run(toggleList("bullet"), "{- [ ] a\n- [x] b}").out).toBe("{- a\n- b}");
  });
  it("numbered: numbers and toggles; counts per indent level", () => {
    expect(twice(toggleList("numbered"), "{a\nb\nc}")).toEqual(["{1. a\n2. b\n3. c}", "{a\nb\nc}"]);
    expect(run(toggleList("numbered"), "{- a\n  - x\n  - y\n- b}").out).toBe("{1. a\n  1. x\n  2. y\n2. b}");
  });
  it("task: toggles and keeps the box state", () => {
    expect(twice(toggleList("task"), "{a\nb}")).toEqual(["{- [ ] a\n- [ ] b}", "{a\nb}"]);
    expect(run(toggleList("task"), "{- [x] a\nb}").out).toBe("{- [x] a\n- [ ] b}");
  });
  it("skips blank lines inside a multi-line selection", () => {
    expect(run(toggleList("bullet"), "{a\n\nb}").out).toBe("{- a\n\n- b}");
  });
  it("keeps indentation", () => {
    expect(twice(toggleList("bullet"), "  {a}")).toEqual(["  - {a}", "  {a}"]);
  });
  it("works for several cursors", () => {
    expect(run(toggleList("bullet"), "a|\nb\nc|").out).toBe("- a|\nb\n- c|");
  });
  it("leaves code blocks alone", () => {
    expect(run(toggleList("bullet"), "```\n{a\nb}\n```").out).toBe("```\n{a\nb}\n```");
  });
  it("empty line gets a marker", () => {
    expect(run(toggleList("bullet"), "|").out).toBe("- |");
  });
});

describe("quote", () => {
  it("toggles", () => {
    expect(twice(toggleQuote, "{a\nb}")).toEqual(["{> a\n> b}", "{a\nb}"]);
  });
  it("keeps a blank line inside a quote with a bare >", () => {
    expect(run(toggleQuote, "{a\n\nb}").out).toBe("{> a\n>\n> b}");
    expect(twice(toggleQuote, "{a\n\nb}")[1]).toBe("{a\n\nb}");
  });
  it("leaves code blocks alone", () => {
    expect(run(toggleQuote, "```\nco|de\n```").out).toBe("```\nco|de\n```");
  });
});

describe("toggle task (Ctrl+Enter)", () => {
  it("ticks and unticks, keeping X", () => {
    const mem = new TaskMemory();
    const s0 = make("- [ ] a|");
    const s1 = s0.update(toggleTask(s0, mem)!).state;
    expect(show(s1)).toBe("- [x] a|");
    const s2 = s1.update(toggleTask(s1, mem)!).state;
    expect(show(s2)).toBe("- [ ] a|");
    const x0 = make("- [X] a|");
    const x1 = x0.update(toggleTask(x0, mem)!).state;
    expect(show(x1)).toBe("- [ ] a|");
    const mapped = new TaskMemory();
    const y0 = make("- [X] a|");
    const y1 = y0.update(toggleTask(y0, mapped)!).state;
    expect(show(y1.update(toggleTask(y1, mapped)!).state)).toBe("- [X] a|");
  });
  it("turns plain list items into tasks, numbered too", () => {
    expect(run((s) => toggleTask(s), "- a|").out).toBe("- [ ] a|");
    expect(run((s) => toggleTask(s), "1. a|").out).toBe("1. [ ] a|");
  });
  it("does nothing on other lines", () => {
    expect(run((s) => toggleTask(s), "plain|").out).toBe("plain|");
    expect(toggleTask(make("plain|"))).toBeNull();
  });
  it("several lines: ticks all if any is unticked, else unticks all", () => {
    expect(run((s) => toggleTask(s), "{- [ ] a\n- [x] b}").out).toBe("{- [x] a\n- [x] b}");
    expect(run((s) => toggleTask(s), "{- [x] a\n- [x] b}").out).toBe("{- [ ] a\n- [ ] b}");
  });
  it("leaves code blocks alone", () => {
    expect(toggleTask(make("```\n- [ ] a|\n```"))).toBeNull();
  });
});

describe("horizontal rule", () => {
  it("goes below the current line with blank lines around it", () => {
    expect(run(insertRule, "abc|\ndef").out).toBe("abc\n\n---|\n\ndef");
  });
  it("replaces an empty line", () => {
    expect(run(insertRule, "a\n\n|\n\nb").out).toBe("a\n\n---|\n\nb");
  });
  it("is not inserted inside a code block", () => {
    expect(insertRule(make("```\nco|de\n```"))).toBeNull();
  });
});

describe("format state", () => {
  const at = (s: string) => formatStateAt(make(s));
  it("bold, italic, strike, code, link", () => {
    expect(at("**a|b**").bold).toBe(true);
    expect(at("*a|b*").italic).toBe(true);
    expect(at("~~a|b~~").strike).toBe(true);
    expect(at("`a|b`").code).toBe(true);
    expect(at("[a|b](u)").link).toBe(true);
    expect(at("a|b").bold).toBe(false);
  });
  it("headings, lists, quote", () => {
    expect(at("## a|b").heading).toBe(2);
    expect(at("a|b").heading).toBe(0);
    expect(at("- a|b").list).toBe("bullet");
    expect(at("1. a|b").list).toBe("numbered");
    expect(at("- [ ] a|b").list).toBe("task");
    expect(at("> a|b").quote).toBe(true);
    expect(at("plain|").list).toBeNull();
  });
});

describe("formatting inside code (S07-11)", () => {
  const why = (spec: string, id: string) => codeBlocker(make(spec))(id);
  const ALL = ["format.bold", "format.italic", "format.strike", "format.link", "format.paragraph", "format.heading1", "format.bullet", "format.numbered", "format.task", "format.toggleTask", "format.quote", "format.rule", "table.insert", "table.standardize", "table.standardizeAll"];

  it("tells the context from the syntax tree", () => {
    const ctx = (spec: string) => codeContext(make(spec));
    expect(ctx("plain| text")).toBe("none");
    expect(ctx("```\nco|de\n```")).toBe("block");
    expect(ctx("|```\ncode\n```")).toBe("block");
    expect(ctx("para\n\n    ind|ented\n")).toBe("block");
    expect(ctx("a `co|de` b")).toBe("inline");
    expect(ctx("a `{co}de` b")).toBe("inline");
    // A cursor next to the backticks is outside the span.
    expect(ctx("a |`code` b")).toBe("none");
    expect(ctx("a `code`| b")).toBe("none");
    // Both ends outside code, a block in between: not code.
    expect(ctx("{one\n\n```\ncode\n```\n\ntwo}")).toBe("none");
    expect(ctx("{one\n\n```\nco}de\n```")).toBe("partial");
    expect(ctx("a {b `c} d`")).toBe("partial");
    // Two different blocks.
    expect(ctx("```\n{a\n```\n\n```\nb}\n```")).toBe("partial");
  });

  it("inside a fenced block every command is unavailable except the Code block toggle", () => {
    for (const id of ALL) expect(why("```\nco|de\n```", id), id).toBeTruthy();
    expect(why("```\nco|de\n```", "format.code")).toBeTruthy();
    expect(why("```\nco|de\n```", "format.codeBlock")).toBeNull();
    expect(why("```\n{code}\n```", "format.codeBlock")).toBeNull();
    expect(why("para\n\n    ind|ented\n", "format.bold")).toBeTruthy();
    expect(why("para\n\n    ind|ented\n", "format.codeBlock")).toBeNull();
  });

  it("inside inline code every command is unavailable except the Inline code toggle", () => {
    for (const id of ALL) expect(why("a `co|de` b", id), id).toBeTruthy();
    expect(why("a `co|de` b", "format.codeBlock")).toBeTruthy();
    expect(why("a `co|de` b", "format.code")).toBeNull();
  });

  it("in normal text everything is available, also around a code span and over a block", () => {
    for (const id of [...ALL, "format.code", "format.codeBlock"]) {
      expect(why("plain| text", id), id).toBeNull();
      expect(why("a |`code` b", id), id).toBeNull();
      expect(why("{one\n\n```\ncode\n```\n\ntwo}", id), id).toBeNull();
    }
  });

  it("a selection that only partly overlaps code is unavailable, but a cursor end in a fence keeps Code block", () => {
    for (const id of [...ALL, "format.code", "format.codeBlock"]) expect(why("a {b `c} d`", id), id).toBeTruthy();
    const s = make("one\n\n```\ncode\n```");
    const t = s.doc.toString();
    // Anchor in the text, head in the fence: the toggle removes the fence.
    const fwd = s.update({ selection: EditorSelection.single(t.indexOf("one"), t.indexOf("de")) }).state;
    expect(codeBlocker(fwd)("format.codeBlock")).toBeNull();
    expect(codeBlocker(fwd)("format.bold")).toBeTruthy();
    // Anchor in the fence, head in the text: the fence would be wrapped, so no.
    const rev = s.update({ selection: EditorSelection.single(t.indexOf("de"), t.indexOf("one")) }).state;
    expect(codeBlocker(rev)("format.codeBlock")).toBeTruthy();
  });

  it("inline commands leave the document alone inside a fence or an inline span", () => {
    for (const cmd of [toggleBold, toggleItalic, toggleStrike, insertLink]) {
      expect(strip(run(cmd, "```\n{code}\n```").out)).toBe("```\ncode\n```");
      expect(strip(run(cmd, "```\nco|de\n```").out)).toBe("```\ncode\n```");
      expect(strip(run(cmd, "a `co|de` b").out)).toBe("a `code` b");
    }
    expect(strip(run(toggleInlineCode, "```\nco|de\n```").out)).toBe("```\ncode\n```");
  });

  it("Code block still toggles inside a fence and inside an indented block", () => {
    expect(run(toggleCodeBlock, "```\nco|de\n```").out).toBe("co|de");
    expect(strip(run(toggleCodeBlock, "para\n\n    one\n      two|\n").out)).toBe("para\n\none\n  two\n");
  });

  it("Inline code unwraps from anywhere inside the span, padded spans too", () => {
    expect(run(toggleInlineCode, "a `co|de` b").out).toBe("a co|de b");
    expect(run(toggleInlineCode, "a `a b|c d` e").out).toBe("a a b|c d e");
    expect(run(toggleInlineCode, "a `{b c}` e").out).toBe("a {b c} e");
    expect(strip(run(toggleInlineCode, "a `` `x| `` b").out)).toBe("a `x b");
  });

  it("the code-block button shows pressed", () => {
    expect(formatStateAt(make("```\nco|de\n```")).codeBlock).toBe(true);
    expect(formatStateAt(make("plain|")).codeBlock).toBe(false);
  });

  it("with several cursors, the ones in code are skipped", () => {
    expect(strip(run(toggleBold, "{a} and\n\n```\nco|de\n```").out)).toBe("**a** and\n\n```\ncode\n```");
  });
});

describe("inline commands over several blocks (S07-10)", () => {
  const text = (cmd: FormatCommand, spec: string) => strip(run(cmd, spec).out);

  it("wrap each paragraph, skipping blank lines", () => {
    expect(text(toggleBold, "{one\n\ntwo}")).toBe("**one**\n\n**two**");
    expect(text(toggleItalic, "{one\n\n\ntwo}")).toBe("*one*\n\n\n*two*");
    expect(text(toggleStrike, "{one\n\ntwo}")).toBe("~~one~~\n\n~~two~~");
  });

  it("keep a soft-wrapped paragraph together", () => {
    expect(text(toggleBold, "{one\ntwo}")).toBe("**one\ntwo**");
    expect(text(toggleBold, "{one\ntwo\n\nthree}")).toBe("**one\ntwo**\n\n**three**");
  });

  it("wrap only the content after a list or task prefix", () => {
    expect(text(toggleBold, "{- a\n- b\n  - c}")).toBe("- **a**\n- **b**\n  - **c**");
    expect(text(toggleBold, "{1. a\n2. [ ] b\n3) c}")).toBe("1. **a**\n2. [ ] **b**\n3) **c**");
    expect(text(toggleBold, "{- a\n  more\n- b}")).toBe("- **a\n  more**\n- **b**");
  });

  it("wrap only the content after quote markers", () => {
    expect(text(toggleBold, "{> a\n>\n> b}")).toBe("> **a**\n>\n> **b**");
    expect(text(toggleBold, "{> a\n> b}")).toBe("> **a\n> b**");
    expect(text(toggleBold, "{> - a\n> - b}")).toBe("> - **a**\n> - **b**");
  });

  it("wrap the heading text, not the #", () => {
    expect(text(toggleBold, "{# T\ntext}")).toBe("# **T**\n**text**");
  });

  it("skip code blocks, tables, rules and indented code inside the selection", () => {
    expect(text(toggleBold, "{a\n\n```\ncode\n```\n\nb}")).toBe("**a**\n\n```\ncode\n```\n\n**b**");
    // (`make` reads `|` as a cursor, so a table is built by hand.)
    const doc = "a\n\n| h | i |\n| --- | --- |\n| 1 | 2 |\n\nb";
    let s = createEditorState(doc, "\n").update({ selection: EditorSelection.single(0, doc.length) }).state;
    ensureSyntaxTree(s, s.doc.length, 5000);
    s = s.update(toggleBold(s)!).state;
    expect(s.doc.toString()).toBe("**a**\n\n| h | i |\n| --- | --- |\n| 1 | 2 |\n\n**b**");
    expect(text(toggleBold, "{a\n\n---\n\nb}")).toBe("**a**\n\n---\n\n**b**");
    expect(text(toggleBold, "{a\n\n    indented\n\nb}")).toBe("**a**\n\n    indented\n\n**b**");
  });

  it("ignore blanks around the selection and a selection that ends at a line start", () => {
    expect(text(toggleBold, "{ one \n\n two }")).toBe(" **one** \n\n **two** ");
    expect(text(toggleBold, "{one\n}two")).toBe("**one**\ntwo");
    expect(text(toggleBold, "x {one\ntwo} y")).toBe("x **one\ntwo** y");
  });

  it("toggle off again, also from the selection the command leaves", () => {
    for (const [cmd, spec] of [
      [toggleBold, "{one\n\ntwo}"],
      [toggleItalic, "{- a\n- b}"],
      [toggleStrike, "{> a\n>\n> b}"],
      [toggleInlineCode, "{one\n\ntwo}"],
      [toggleBold, "{# T\n\ntext\nmore}"],
    ] as [FormatCommand, string][]) {
      const [a, b] = twice(cmd, spec);
      expect(strip(a), spec).not.toBe(strip(spec));
      expect(strip(b), spec).toBe(strip(spec));
    }
  });

  it("toggling over pieces that are partly marked adds the missing ones; all marked removes all", () => {
    expect(text(toggleBold, "{**a**\n\nb}")).toBe("**a**\n\n**b**");
    expect(text(toggleBold, "{**a**\n\n**b**}")).toBe("a\n\nb");
    expect(text(toggleBold, "{- **a**\n- **b**}")).toBe("- a\n- b");
  });

  it("inline code and links go per block too", () => {
    expect(text(toggleInlineCode, "{one\n\n- two}")).toBe("`one`\n\n- `two`");
    expect(text(insertLink, "{one\n\n- two}")).toBe("[one](url)\n\n- [two](url)");
    expect(text(insertLink, "{[one](u)\n\n[two](v)}")).toBe("one\n\ntwo");
  });

  it("is one transaction with a valid selection", () => {
    const r = run(toggleBold, "{one\n\ntwo}");
    expect(r.state.selection.main.from).toBeLessThan(r.state.selection.main.to);
    expect(r.state.doc.toString()).toBe("**one**\n\n**two**");
  });

  it("a single-line selection still behaves as before", () => {
    expect(run(toggleBold, "a {one} b").out).toBe("a **{one}** b");
    expect(run(toggleBold, "- {one}").out).toBe("- **{one}**");
  });

  it("only blank lines selected: nothing to do", () => {
    expect(run(toggleBold, "a\n{\n\n}b").out).toBe("a\n{\n\n}b");
  });
});
