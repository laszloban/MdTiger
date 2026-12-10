// "Make MdTiger your default Markdown app?" (FR-APP-05): a non-blocking banner, shown 3 s after startup when
// MdTiger is not the default for .md and the setting `defaultApp.ask` is on. Windows does not let an app make
// itself the default, so *Make default…* opens the Default apps page and says what to pick there.

import type { SettingsStore } from "../core/settings";
import type { Host } from "../host/host";
import type { Layout } from "./layout";

/** How long after startup the check runs, so it never delays the first paint. */
export const DEFAULT_APP_DELAY_MS = 3000;

export interface DefaultAppDeps {
  host: Pick<Host, "defaultAppStatus" | "openDefaultAppsSettings">;
  settings: Pick<SettingsStore, "get" | "set">;
  layout: Pick<Layout, "banner" | "notify">;
}

export interface DefaultAppPrompt {
  /** Runs the check now (the caller waits `DEFAULT_APP_DELAY_MS` after startup). */
  check(): Promise<void>;
  /** Opens the Default apps page with the hint (also used by Settings → System). */
  makeDefault(): void;
}

export function mountDefaultAppPrompt(d: DefaultAppDeps): DefaultAppPrompt {
  let bar: HTMLElement | null = null;

  const hide = () => {
    bar?.remove();
    bar = null;
  };
  const makeDefault = () => {
    void d.host.openDefaultAppsSettings().catch(() => {});
    d.layout.notify("In the Default apps page, choose MdTiger for .md and .markdown.");
  };
  const button = (id: string, label: string, run: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.id = id;
    b.textContent = label;
    b.addEventListener("click", run);
    return b;
  };

  return {
    makeDefault,
    async check() {
      if (!d.settings.get("defaultApp.ask") || bar) return;
      let status: { isDefault: boolean } | null = null;
      try {
        status = await d.host.defaultAppStatus();
      } catch {
        return; // not knowing is not a reason to bother the user
      }
      if (status.isDefault) return;
      bar = document.createElement("div");
      bar.id = "app-banner";
      bar.setAttribute("role", "status");
      const text = document.createElement("span");
      text.id = "app-banner-text";
      text.textContent = "MdTiger isn't your default app for Markdown files.";
      bar.append(
        text,
        button("default-make", "Make default…", () => {
          hide();
          makeDefault();
        }),
        button("default-later", "Not now", hide),
        button("default-never", "Don't ask again", () => {
          d.settings.set("defaultApp.ask", false);
          hide();
        }),
      );
      d.layout.banner.before(bar);
    },
  };
}
