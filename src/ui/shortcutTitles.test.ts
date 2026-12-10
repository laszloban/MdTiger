import { beforeEach, describe, expect, it } from "vitest";
import { CommandRegistry } from "../core/commands";
import { bindShortcutTitles, shortcutTitle } from "./shortcutTitles";

describe("shortcut titles", () => {
  const registry = new CommandRegistry(false);
  registry.register({ id: "view.split", label: "Split view", shortcut: "Mod-3", run: () => {} });
  registry.register({ id: "view.width.cycle", label: "Cycle", run: () => {} });
  bindShortcutTitles(registry);

  beforeEach(() => registry.setOverrides({}));

  it("appends the command's current shortcut and follows a rebinding", () => {
    const b = document.createElement("button");
    document.body.append(b);
    shortcutTitle(b, "Split", "view.split");
    expect(b.title).toBe("Split (Ctrl+3)");
    registry.setOverrides({ "view.split": "Alt-s" });
    expect(b.title).toBe("Split (Alt+S)");
    registry.setOverrides({ "view.split": null });
    expect(b.title).toBe("Split");
    b.remove();
  });

  it("a command with no shortcut gets the plain title, and a hint element shows the key itself", () => {
    const b = document.createElement("button");
    shortcutTitle(b, "Cycle", "view.width.cycle");
    expect(b.title).toBe("Cycle");
    const k = document.createElement("kbd");
    k.dataset.kbdCommand = "view.split";
    document.body.append(k);
    registry.setOverrides({ "view.split": "Mod-Shift-s" });
    expect(k.textContent).toBe("Ctrl+Shift+S");
    k.remove();
  });
});
