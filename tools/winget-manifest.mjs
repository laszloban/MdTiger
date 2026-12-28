// Writes the winget manifest (schema 1.6, three YAML files) for a version into
// winget/manifests/m/MdTiger/MdTiger/<version>/, from the installer's SHA-256.
//
//   node tools/winget-manifest.mjs 1.0.0                 reads release/1.0.0/SHA256SUMS.txt
//   node tools/winget-manifest.mjs 1.0.0 <sha256>        uses this hash (e.g. of the file the workflow uploaded)
//
// The hash must be the one of the installer that is published on GitHub, so after the release is published check it
// against the Release page (or use `wingetcreate update`, see winget/README.md).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ID = "MdTiger.MdTiger";
const REPO = "https://github.com/laszloban/MdTiger";
const SCHEMA = "https://aka.ms/winget-manifest";

export function manifests({ version, sha256, date }) {
  const file = `MdTiger_${version}_x64-setup.exe`;
  const head = (type, schemaName) =>
    `# yaml-language-server: $schema=${SCHEMA}.${schemaName}.1.6.0.schema.json\n`;
  return {
    [`${ID}.yaml`]:
      head("version", "version") +
      `PackageIdentifier: ${ID}\nPackageVersion: ${version}\nDefaultLocale: en-US\nManifestType: version\nManifestVersion: 1.6.0\n`,
    [`${ID}.locale.en-US.yaml`]:
      head("defaultLocale", "defaultLocale") +
      [
        `PackageIdentifier: ${ID}`,
        `PackageVersion: ${version}`,
        `PackageLocale: en-US`,
        `Publisher: MdTiger contributors`,
        `PublisherUrl: ${REPO}`,
        `PublisherSupportUrl: ${REPO}/issues`,
        `PackageName: MdTiger`,
        `PackageUrl: ${REPO}`,
        `License: MIT`,
        `LicenseUrl: ${REPO}/blob/main/LICENSE`,
        `Copyright: Copyright (c) 2026 MdTiger contributors`,
        `ShortDescription: A fast Markdown viewer and editor`,
        `Description: MdTiger opens Markdown files instantly, renders tables, Mermaid diagrams and code blocks (with selectable, copyable code), and lets you edit the source with a formatting toolbar. Works offline.`,
        `Moniker: mdtiger`,
        `Tags:\n- markdown\n- editor\n- viewer\n- mermaid`,
        `ReleaseNotesUrl: ${REPO}/releases/tag/v${version}`,
        `ManifestType: defaultLocale`,
        `ManifestVersion: 1.6.0`,
        ``,
      ].join("\n"),
    [`${ID}.installer.yaml`]:
      head("installer", "installer") +
      [
        `PackageIdentifier: ${ID}`,
        `PackageVersion: ${version}`,
        `InstallerType: nullsoft`,
        `Scope: user`,
        `InstallModes:\n- interactive\n- silent\n- silentWithProgress`,
        `InstallerSwitches:\n  Silent: /S\n  SilentWithProgress: /S`,
        `UpgradeBehavior: install`,
        `FileExtensions:\n- md\n- markdown`,
        `ReleaseDate: ${date}`,
        `Installers:\n- Architecture: x64\n  InstallerUrl: ${REPO}/releases/download/v${version}/${file}\n  InstallerSha256: ${sha256.toUpperCase()}\n  ProductCode: MdTiger`,
        `ManifestType: installer`,
        `ManifestVersion: 1.6.0`,
        ``,
      ].join("\n"),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const version = process.argv[2];
  if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) {
    console.error("usage: node tools/winget-manifest.mjs <version> [sha256]");
    process.exit(2);
  }
  let sha256 = process.argv[3];
  if (!sha256) {
    const sums = join(ROOT, "release", version, "SHA256SUMS.txt");
    if (!existsSync(sums)) {
      console.error(`${sums} not found: run tools/release.ps1 first, or pass the installer's SHA-256`);
      process.exit(2);
    }
    sha256 = readFileSync(sums, "utf8")
      .split(/\r?\n/)
      .map((l) => /^([0-9a-f]{64}) \*(.+)$/i.exec(l))
      .find((m) => m && m[2] === `MdTiger_${version}_x64-setup.exe`)?.[1];
  }
  if (!/^[0-9a-f]{64}$/i.test(sha256 ?? "")) {
    console.error("no valid SHA-256 for the installer");
    process.exit(2);
  }
  const dir = join(ROOT, "winget", "manifests", "m", "MdTiger", "MdTiger", version);
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(manifests({ version, sha256, date: new Date().toISOString().slice(0, 10) }))) {
    writeFileSync(join(dir, name), text);
  }
  console.log(`winget manifest written to ${dir}`);
}
