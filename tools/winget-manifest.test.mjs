import { describe, expect, it } from "vitest";
import { manifests } from "./winget-manifest.mjs";

describe("winget manifest", () => {
  const files = manifests({ version: "1.2.3", sha256: "ab".repeat(32), date: "2027-01-02" });
  it("has the three files of a multi-file manifest", () => {
    expect(Object.keys(files).sort()).toEqual(["MdTiger.MdTiger.installer.yaml", "MdTiger.MdTiger.locale.en-US.yaml", "MdTiger.MdTiger.yaml"]);
  });
  it("describes a per-user NSIS installer at the release URL", () => {
    const installer = files["MdTiger.MdTiger.installer.yaml"];
    expect(installer).toContain("InstallerType: nullsoft");
    expect(installer).toContain("Scope: user");
    expect(installer).toContain("/releases/download/v1.2.3/MdTiger_1.2.3_x64-setup.exe");
    expect(installer).toContain(`InstallerSha256: ${"AB".repeat(32)}`);
    expect(installer).toContain("Silent: /S");
  });
});
