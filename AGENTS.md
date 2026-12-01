# Expo HAS CHANGED

Read the exact versioned docs at https://docs.expo.dev/versions/v57.0.0/ before writing any code.

## Versioning Before Updates / Builds
- **CRITICAL**: Before EVERY update or build, ALWAYS update `src/config/version.ts`:
  - Increment `otaVersion` and `releaseTag` (e.g., `5.2.3` -> `5.2.4`).
  - Update `releaseName` with a concise summary of the changes.
  - Update `releaseDate` with the current date (YYYY-MM-DD).

## OTA Updates (EAS Update) & Builds
- **CRITICAL PERMISSION GATE**: NEVER run an OTA update (`eas update`) or a build (`eas build`) automatically. ALWAYS ask the user for explicit confirmation first before running any deployment or build command.
- Always target **Android only** (`--platform android`) when pushing OTA updates. Never build or push iOS bundles unless explicitly requested.
- Standard deployment command:
  `npx eas-cli update --branch preview --environment preview --platform android --message "<message>" --non-interactive`

## Android APK Build & Self-Hosted Rollout Workflow
Whenever preparing or completing a native Android APK build (`npx eas-cli build --platform android --profile preview --non-interactive`), ALWAYS follow and guide the user through these steps in order:
1. **Version & Pre-Build Checks** (before asking to start the build):
   - Update `app.json` (`expo.version`), `package.json` (`version`), `package-lock.json` (`version`), and `src/config/version.ts` (`baseVersion`, `otaVersion`, `releaseTag`, `releaseName`, `releaseDate`) to the new version (e.g., `7.0` / `v7.0.1`).
   - Run `npx tsc --noEmit`, `npm ci --dry-run --include=dev --ignore-scripts`, `npx expo config --type introspect`, and `npx patch-package --error-on-fail`.
   - Ask explicit user confirmation before launching `eas build`.
2. **Fetch APK URL & Publish on `ext.sevennova.in`** (after build finishes):
   - Run `npx eas-cli build:view <build-id> --json` to retrieve `artifacts.buildUrl`.
   - Instruct the user to **upload the APK first** into `shorty-api`'s `<CACHE_DIR>/releases/shorty-<version>.apk` (`curl -L "<artifacts.buildUrl>" -o shorty-<version>.apk`) and confirm `curl.exe -I https://ext.sevennova.in/downloads/shorty-<version>.apk` returns `HTTP/1.1 200 OK` **before** advertising the new version.
   - Instruct the user to **update `app-release.json` second** on the `shorty-api` server (in `<CACHE_DIR>/app-release.json`, and keep local `shorty-api/data/app-release.json` synced) with `latestVersion`, `displayVersion`, `releaseTag`, `downloadUrl` (`https://ext.sevennova.in/downloads/shorty-<version>.apk`), `isActive: true`, `releaseNotes`, `updatedAt`, and `publishedAt` so older APKs trigger `ApkUpdateModal`.
   - Verify live with `curl.exe https://ext.sevennova.in/api/app-version` returning the new `latestVersion` and download URL.
