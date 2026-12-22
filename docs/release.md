# Releasing MdTiger

Releases ship unsigned (code signing is planned, see below). The owner tags and publishes the draft release;
publishing it starts the winget submission.

## One version

`package.json` is the source. `node tools/set-version.mjs 1.1.0` copies it into `src-tauri/tauri.conf.json`,
`src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` and `package-lock.json`; `node tools/set-version.mjs --check` (also a
unit test) fails if they differ. The About box, the exe's file properties and the installer all show this version.

## Steps

1. Set the version, fill in `CHANGELOG.md`, commit.
2. Close every running MdTiger and leave the machine alone, then `pwsh tools/release.ps1`. It runs `npm run check`
   (with the end-to-end suites) and `npm run perf`, builds the installer, writes `release\<version>\`
   (`MdTiger_<version>_x64-setup.exe`, `MdTiger_<version>_x64-portable.zip`, `SHA256SUMS.txt`) and the winget
   manifest. Optionally run the installer test: `$env:MDTIGER_INSTALL_TEST = "1"; node --test tests/e2e/s12-install.test.mjs`
   (it installs into your profile and removes it again).
3. Try the installer by hand (the manual acceptance list in `Planning/steps/S12-packaging-and-release.md`).
4. Tag and push: `git tag v<version>; git push origin v<version>`. The *Release* workflow builds the same files on
   `windows-latest` and creates a **draft** release. Compare its `SHA256SUMS.txt` with the local one only if you
   need the two builds to be bit-identical: they are not (timestamps), so winget must use the workflow's hash.
5. Review and publish the draft on GitHub.
6. winget: publishing the release starts the *winget* workflow, which submits the new version to
   `microsoft/winget-pkgs` (needs the `WINGET_TOKEN` secret; `winget/README.md`). Follow its pull request there.

## Files

| File | What |
|---|---|
| `src-tauri/tauri.conf.json` | bundle section: NSIS, per-user, file associations (ProgId `MdTiger.md`, the same constant as `system::PROG_ID`, checked by a cargo test), WebView2 `downloadBootstrapper`, exe metadata |
| `src-tauri/tauri.macos.conf.json` | macOS only: replaces the file association list, repeating the Markdown entry and adding folders as an alternate handler (Finder stays the default) |
| `src-tauri/installer.nsi` | Tauri's NSIS template with two marked changes: default folder `%LOCALAPPDATA%\Programs\MdTiger`, no desktop shortcut in silent installs unless `/DESKTOP` |
| `src-tauri/installer-hooks.nsh` | document icon, "Open with" and registered-application entries, clean removal, `/DELETEAPPDATA` |
| `src-tauri/installer-lang-en.nsh` | Tauri's English installer strings, with the uninstaller checkbox renamed to "Also remove settings, styles and logs" |
| `src-tauri/icons/document.ico` | the `.md` document icon, made by `tools/make-doc-icon.ps1` from `assets/icon/Tiger.png` |
| `tools/package.ps1` | installer copy, portable zip (`portable.flag`, `data\`), checksums: shared by `release.ps1` and the workflow |
| `tools/portable-readme.txt` | `README.txt` inside the portable zip |
| `tools/shortcuts-md.mjs` | regenerates the shortcut table in `README.md` from the real command registry (`--write`, `--check`) |
| `tools/screenshots.mjs` | README screenshots from the release exe |

## Updating Tauri

`src-tauri/installer.nsi` and `installer-lang-en.nsh` are copies of the template and language file of the Tauri
CLI used when they were made (2.12.6). A newer CLI may add strings or template variables: when `tauri` is updated,
fetch its template (`crates/tauri-bundler/src/bundle/windows/nsis/installer.nsi` at the matching tag), re-apply the
two changes marked `MdTiger`, and copy the new `English.nsh` from `src-tauri/target/release/nsis/x64/` (rename the
`deleteAppData` string again). Then run the installer test.

## Signing later (OI-03)

The workflow has a marked place for a signing step between the build and the packaging
(`.github/workflows/release.yml`). Packaging takes the files at the build paths, so adding SignPath there needs no
other change. Tauri can also sign during the build through `bundle.windows.signCommand`.
