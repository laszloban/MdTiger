# winget

MdTiger is published to the Windows Package Manager as **`MdTiger.MdTiger`** (per-user NSIS installer, no admin
rights). The manifests under `manifests/` are generated, not edited by hand. The *winget* workflow submits each
published release to `microsoft/winget-pkgs` (below).

## Each release (automatic)

Publishing a GitHub release (not a prerelease) starts the *winget* workflow (`.github/workflows/winget.yml`):

1. It downloads `MdTiger_<version>_x64-setup.exe` from the release and checks it against the release's
   `SHA256SUMS.txt`.
2. It writes the manifest with `node tools/winget-manifest.mjs <version> <sha256>` and uploads it as an artifact
   (`winget-manifest-<version>`).
3. It submits it with `wingetcreate submit`: wingetcreate forks `microsoft/winget-pkgs` into the token owner's
   account, adds `manifests/m/MdTiger/MdTiger/<version>/` and opens the pull request. The same command works for the
   first version of the package and for later ones.

The pull request is then checked by an automatic pipeline (it installs the package in a sandbox and scans it) and by
a moderator. An unsigned installer may be flagged by the SmartScreen/antivirus step; answer in the pull request.

To run it again, or for an older release: *Actions → winget → Run workflow*, with the tag (e.g. `v1.1.0`). Untick
*submit* to only build the manifest artifact.

### Setup (once)

The workflow needs a repository secret **`WINGET_TOKEN`**: a classic personal access token of the GitHub account
that should own the fork and the pull request, with the **`public_repo`** scope. Create it under *GitHub → Settings →
Developer settings → Personal access tokens (classic)*, then add it under *the repository → Settings → Secrets and
variables → Actions*. Without it the workflow still builds the manifest artifact and only warns.

## By hand

To check a manifest locally (Windows Sandbox or a throw-away VM), download the artifact or generate it:

```powershell
node tools/winget-manifest.mjs 1.1.0 <sha256 from SHA256SUMS.txt on the release>
winget validate --manifest winget/manifests/m/MdTiger/MdTiger/1.1.0
winget settings --enable LocalManifestFiles        # once, as administrator
winget install --manifest winget/manifests/m/MdTiger/MdTiger/1.1.0
winget uninstall MdTiger.MdTiger
```

The manifests committed under `manifests/` are examples; the workflow's are the ones submitted. The 1.0.0 one holds
the hash of a local build, not of the published installer.

The installer's `/S` switch is silent; `ProductCode: MdTiger` is the name of its Add/Remove Programs registry key.
