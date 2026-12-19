# winget

MdTiger is published to the Windows Package Manager as **`MdTiger.MdTiger`** (per-user NSIS installer, no admin
rights). The manifests under `manifests/` are generated, not edited by hand. The submission itself is done by the
owner: it needs a GitHub account and opens a pull request on `microsoft/winget-pkgs`.

## Each release

1. Publish the GitHub release (the draft the release workflow made) so that the installer URL works.
2. Generate the manifest with the hash of the installer that is **on the release page** (the workflow's build, not a
   local one):

   ```powershell
   node tools/winget-manifest.mjs 1.0.0 <sha256 from SHA256SUMS.txt on the release>
   ```

   This writes `winget/manifests/m/MdTiger/MdTiger/1.0.0/` (three YAML files).
3. Validate and test it locally (Windows Sandbox or a throw-away VM):

   ```powershell
   winget validate --manifest winget/manifests/m/MdTiger/MdTiger/1.0.0
   winget settings --enable LocalManifestFiles        # once, as administrator
   winget install --manifest winget/manifests/m/MdTiger/MdTiger/1.0.0
   winget uninstall MdTiger.MdTiger
   ```

4. Submit it. Either let `wingetcreate` do it (it forks `microsoft/winget-pkgs`, adds the files, opens the pull
   request):

   ```powershell
   winget install Microsoft.WingetCreate
   # first version of the package:
   wingetcreate submit winget/manifests/m/MdTiger/MdTiger/1.0.0
   # later versions, without this folder:
   wingetcreate update MdTiger.MdTiger --version 1.1.0 --urls https://github.com/laszloban/MdTiger/releases/download/v1.1.0/MdTiger_1.1.0_x64-setup.exe --submit
   ```

   or copy the folder to `manifests/m/MdTiger/MdTiger/1.0.0/` in your fork of `microsoft/winget-pkgs` and open the
   pull request yourself.
5. The pull request is checked by an automatic pipeline (it installs the package in a sandbox and scans it) and by
   a moderator. An unsigned installer may be flagged by the SmartScreen/antivirus step; answer in the pull request.

The installer's `/S` switch is silent; `ProductCode: MdTiger` is the name of its Add/Remove Programs registry key.
