# Development Guide

## Prerequisites

- Windows 10 or Windows 11
- Node.js 20 or newer
- npm 10 or newer
- Rust stable toolchain
- WebView2
- RSAT Active Directory PowerShell tools

## Install Dependencies

```bash
npm install
```

## Useful Commands

```bash
npm run dev
npm run build
npm run tauri:dev
npm run tauri:build
npm run cargo:check
npm run lint
npm test
npm run demo:build
```

## Recommended Validation Flow

Before opening a pull request:

```bash
cargo check --manifest-path src-tauri/Cargo.toml
npm run lint
npm test
npm run build
```

## Local Environment Notes

- `npm run dev` in a browser and `npm run demo:build` use the made-up directory in `src/lib/demo.ts`. Only the normal Tauri app reaches Active Directory.
- The desktop application assumes a Windows environment with AD connectivity.
- Without RSAT, lists still load over LDAP, but opening a record, every change and the deeper reports fail with a message that says what to install.
- `cargo test live_ -- --ignored --nocapture` in `src-tauri` compares the fast reads with the PowerShell scripts on the domain this PC is joined to. It only reads, and prints counts, times and field names. Run it after changing `src/directory` or a read script. Ties may come out in another order, and a record that changes during the run shows as a difference.

## Repository Hygiene

- Do not commit `dist/`, `node_modules/`, or `src-tauri/target/`.
- Do not commit private certificates, `.env` files, or captured credentials.
- Avoid embedding environment-specific domain names or admin usernames in docs or screenshots.

## Commit Recommendations

Keep commits focused and descriptive:

- `feat: add cached dashboard drill-down navigation`
- `fix: scope refresh to active route query families`
- `docs: clarify Windows and RSAT requirements`
