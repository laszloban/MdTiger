// Ctrl+click on a link in the source editor follows it (FR-LINK-02), and the
// pointer becomes a hand while Ctrl is held over a link.

import { syntaxTree } from "@codemirror/language";
import type { EditorState, Extension } from "@codemirror/state";
import { EditorView, ViewPlugin } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";

const LINK_NODES = new Set(["Link", "Image", "Autolink", "URL"]);

/** The target of the link, image or bare URL at `pos`, as written in the document; null if there is none. */
export function linkHrefAt(state: EditorState, pos: number): string | null {
  const tree = syntaxTree(state);
  let node: SyntaxNode | null = tree.resolveInner(pos, 1);
  if (node.from > pos || node.to < pos) node = tree.resolveInner(pos, -1);
  while (node && !LINK_NODES.has(node.name)) node = node.parent;
  // A bare URL inside a Link or Autolink is the link's own target: use the enclosing node.
  while (node?.parent && LINK_NODES.has(node.parent.name)) node = node.parent;
  if (!node) return null;
  const text = (n: { from: number; to: number }) => state.sliceDoc(n.from, n.to);
  if (node.name === "URL") {
    const u = text(node);
    return /^www\./i.test(u) ? "http://" + u : u;
  }
  if (node.name === "Autolink") {
    const u = node.getChild("URL");
    const url = u ? text(u) : text(node).slice(1, -1);
    return /^[^@\s]+@[^@\s]+$/.test(url) && !/^mailto:/i.test(url) ? "mailto:" + url : url;
  }
  const url = node.getChild("URL");
  if (url) return text(url).replace(/^<|>$/g, "");
  // Reference link: [text][label], [text][] or [text] with a `[label]: url` definition.
  const lbl = node.getChild("LinkLabel");
  const marks = node.getChildren("LinkMark");
  const inner = marks.length >= 2 ? state.sliceDoc(marks[0].to, marks[1].from) : "";
  const key = (lbl ? text(lbl).slice(1, -1) : inner).trim().toLowerCase() || inner.trim().toLowerCase();
  if (!key) return null;
  let found: string | null = null;
  tree.iterate({
    enter: (n) => {
      if (found !== null) return false;
      if (n.name !== "LinkReference") return undefined;
      const l = n.node.getChild("LinkLabel");
      const u = n.node.getChild("URL");
      if (l && u && state.sliceDoc(l.from + 1, l.to - 1).trim().toLowerCase() === key) found = state.sliceDoc(u.from, u.to).replace(/^<|>$/g, "");
      return false;
    },
  });
  return found;
}

/** Follows links on Ctrl+click and shows a hand over them while Ctrl is held. */
export function ctrlClickLinks(follow: (href: string) => void): Extension {
  const hover = ViewPlugin.fromClass(
    class {
      private x = -1;
      private y = -1;
      private on = false;
      constructor(private readonly view: EditorView) {
        view.dom.addEventListener("mousemove", this.move);
        view.dom.addEventListener("mouseleave", this.leave);
        window.addEventListener("keydown", this.key);
        window.addEventListener("keyup", this.key);
        window.addEventListener("blur", this.leave);
      }
      private set(on: boolean) {
        if (on === this.on) return;
        this.on = on;
        this.view.contentDOM.classList.toggle("cm-ctrl-link", on);
      }
      private refresh(ctrl: boolean) {
        if (!ctrl || this.x < 0) return this.set(false);
        const pos = this.view.posAtCoords({ x: this.x, y: this.y });
        this.set(pos !== null && linkHrefAt(this.view.state, pos) !== null);
      }
      private move = (e: MouseEvent) => {
        this.x = e.clientX;
        this.y = e.clientY;
        this.refresh(e.ctrlKey || e.metaKey);
      };
      private leave = () => {
        this.x = -1;
        this.set(false);
      };
      private key = (e: KeyboardEvent) => {
        if (e.key === "Control" || e.key === "Meta") this.refresh(e.type === "keydown");
      };
      destroy() {
        this.view.dom.removeEventListener("mousemove", this.move);
        this.view.dom.removeEventListener("mouseleave", this.leave);
        window.removeEventListener("keydown", this.key);
        window.removeEventListener("keyup", this.key);
        window.removeEventListener("blur", this.leave);
      }
    },
  );
  return [
    hover,
    EditorView.domEventHandlers({
      mousedown(e, view) {
        if (e.button !== 0 || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return false;
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        const href = pos === null ? null : linkHrefAt(view.state, pos);
        if (href === null) return false;
        e.preventDefault();
        follow(href);
        return true;
      },
    }),
  ];
}
