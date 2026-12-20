# Build server migration

Notes from moving the nightly builds to the new build server. The old machine stays
online until every job below has run green for a week.

## Checklist

- [x] Install the toolchain and the signing tools
- [x] Copy the job definitions and secrets
- [x] Run the first nightly build by hand
- [ ] Switch the DNS name `build.internal` to the new machine
- [ ] Shut down the old server

## Cleaning up old artifacts

Builds older than 30 days are removed every Sunday:

```powershell
# Keep 30 days of builds, and every release build
$cutoff = (Get-Date).AddDays(-30)
Get-ChildItem -Path 'D:\Artifacts' -Directory -Exclude 'release-*' |
    Where-Object { $_.LastWriteTime -lt $cutoff } |
    Remove-Item -Recurse -Force
```

The same rule as a JSON setting, for the job runner:

```json
{ "retention": { "days": 30, "keep": ["release-*"], "schedule": "0 3 * * 0" } }
```

## Jobs

| Job | Schedule | Duration | Status |
|---|---|---:|:---:|
| Nightly build | 02:00 daily | 18 min | green |
| Integration tests | after the build | 41 min | green |
| Docs site | on push to main | 3 min | green |
| Installer | Fridays 16:00 | 9 min | pending |

## How a build moves

```mermaid
flowchart LR
    A[Push to main] --> B[Build]
    B --> C{Tests pass?}
    C -- yes --> D[Publish artifacts]
    C -- no --> E[Notify the team]
    D --> F[Deploy docs site]
```

## Open questions

> Do we keep the old server as a standby, or wipe it once the DNS switch is done?

1. Who owns the signing certificate after the move?
2. Should the installer job run on every release tag instead of Fridays?

### Contacts

- Build server: *infrastructure team*
- Signing certificate: *release manager*
