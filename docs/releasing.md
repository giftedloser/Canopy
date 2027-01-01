# Releasing

## Release Checklist

1. Update version numbers in:
   - `package.json`
   - `package-lock.json`
   - `src-tauri/Cargo.toml`
   - `src-tauri/Cargo.lock`
   - `src-tauri/tauri.conf.json`
2. Update `CHANGELOG.md`.
3. Install the notice generator once, then run the release checks and build:

```bash
cargo install cargo-about --version 0.9.3 --locked --features cli
cargo check --manifest-path src-tauri/Cargo.toml
npm run lint
npm test
npm run build
npm run tauri:build
```

The Tauri build regenerates both third-party notices before bundling. Both
Windows installers place the Rust HTML notice, npm text notice, Canopy MIT
license, and font licenses under the installed `licenses\` directory.

4. Commit the release preparation changes.
5. Create an annotated tag:

```bash
git tag -a v<version> -m "Release v<version>"
```

6. Push the branch and tag:

```bash
git push origin main
git push origin v<version>
```

7. Draft or publish the GitHub release using the generated installer assets from `src-tauri/target/release/bundle/`.
8. Verify the release title, notes, and installer names all reflect the current Canopy version.

## Prerelease Notes

- For MSI targets, use numeric prerelease identifiers such as `1.0.0-1`
- Call prerelease builds `RC1`, `RC2`, and so on in release titles or notes if you want friendlier external wording
- Mark GitHub prereleases explicitly before public GA

## Suggested Release Notes Sections

- Highlights
- Notable fixes
- Security notes
- Installation requirements
- Upgrade notes
