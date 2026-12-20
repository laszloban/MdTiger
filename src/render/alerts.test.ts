// GitHub alert blocks (S14, FR-MD-07).
// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { createEditorState } from "../editor/createEditor";
import { alertType } from "./render";
import { RenderedView } from "./view";

function render(text: string): HTMLElement {
  const state = createEditorState(text, "\n");
  const view = new RenderedView(() => state);
  expect(view.renderNow()).toBe(true);
  return view.doc;
}

describe("alertType", () => {
  it("knows the five types in any case, with trailing blanks", () => {
    expect(alertType("[!NOTE]")).toBe("note");
    expect(alertType("[!tip]  ")).toBe("tip");
    expect(alertType("[!Important]\t")).toBe("important");
    expect(alertType("[!WARNING]")).toBe("warning");
    expect(alertType("[!CAUTION]")).toBe("caution");
  });

  it("rejects anything else", () => {
    expect(alertType("[!DANGER]")).toBeNull();
    expect(alertType("[!NOTE] with a title")).toBeNull();
    expect(alertType(" [!NOTE]")).toBeNull();
    expect(alertType("[NOTE]")).toBeNull();
    expect(alertType("[!NOTE")).toBeNull();
  });
});

describe("alerts", () => {
  it("render each type with its title and icon", () => {
    const el = render(["NOTE", "TIP", "IMPORTANT", "WARNING", "CAUTION"].map((t) => `> [!${t}]\n> Body of ${t}.\n`).join("\n"));
    const alerts = el.querySelectorAll(".markdown-alert");
    expect(alerts.length).toBe(5);
    expect(Array.from(alerts, (a) => a.querySelector(".markdown-alert-title")?.textContent)).toEqual(["Note", "Tip", "Important", "Warning", "Caution"]);
    expect(alerts[3].classList.contains("markdown-alert-warning")).toBe(true);
    expect(alerts[0].querySelector(".markdown-alert-title svg.markdown-alert-icon")).not.toBeNull();
    expect(alerts[0].querySelector("p:not(.markdown-alert-title)")?.textContent).toBe("Body of NOTE.");
    expect(el.querySelector("blockquote")).toBeNull();
  });

  it("keep the inline markup and later blocks of the quote", () => {
    const el = render("> [!tip]\n> Use **bold** here.\n>\n> - one\n> - two\n>\n> Last paragraph.\n");
    const a = el.querySelector(".markdown-alert-tip")!;
    expect(a.querySelector("strong")?.textContent).toBe("bold");
    expect(a.querySelectorAll("li").length).toBe(2);
    expect(a.lastElementChild?.textContent).toBe("Last paragraph.");
    expect(a.textContent).not.toContain("[!tip]");
    expect(a.textContent).not.toContain(">");
  });

  it("carry source offsets", () => {
    const text = "Intro.\n\n> [!NOTE]\n> Body.\n";
    const el = render(text);
    const a = el.querySelector<HTMLElement>(".markdown-alert")!;
    expect(text.slice(Number(a.dataset.from), Number(a.dataset.to))).toBe("> [!NOTE]\n> Body.");
    const p = a.querySelector<HTMLElement>("p[data-from]")!;
    expect(text.slice(Number(p.dataset.from), Number(p.dataset.to))).toBe("> Body.");
  });

  it("may have only the marker", () => {
    const a = render("> [!WARNING]\n").querySelector(".markdown-alert-warning")!;
    expect(a.children.length).toBe(1);
  });

  it("leave other quotes alone", () => {
    const el = render("> [!DANGER]\n> x\n\n> [!NOTE] Title\n> y\n\n> text\n> [!NOTE]\n\n> [x](u)\n");
    expect(el.querySelector(".markdown-alert")).toBeNull();
    expect(el.querySelectorAll("blockquote").length).toBe(4);
    expect(el.querySelector("blockquote")?.textContent).toContain("[!DANGER]");
  });

  it("work inside lists and quotes", () => {
    const el = render("- item\n\n  > [!CAUTION]\n  > careful\n\n> > [!NOTE]\n> > nested\n");
    expect(el.querySelector("li .markdown-alert-caution p:not(.markdown-alert-title)")?.textContent).toBe("careful");
    expect(el.querySelector("blockquote .markdown-alert-note")).not.toBeNull();
  });
});
