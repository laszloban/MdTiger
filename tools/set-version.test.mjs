import { describe, expect, it } from "vitest";
import { cargoTomlVersion, versions } from "./set-version.mjs";

describe("version", () => {
  it("is the same in package.json, tauri.conf.json, Cargo.toml and the lock files", () => {
    const found = versions();
    expect(new Set(Object.values(found)).size, JSON.stringify(found)).toBe(1);
    expect(Object.values(found)[0]).toMatch(/^\d+\.\d+\.\d+$/);
  });
  it("reads the package version, not a dependency's", () => {
    expect(cargoTomlVersion('[package]\nname = "x"\nversion = "2.3.4"\n[dependencies]\nfoo = { version = "9" }\n')).toBe("2.3.4");
  });
});
