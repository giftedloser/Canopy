<a href="https://loserlabs.dev/canopy"><img src=".github/header.png" width="100%" alt="Canopy: Active Directory for help desks. TypeScript, Rust, Tauri, Windows." /></a>

<p align="center">
  <img alt="Status: stable" src="https://img.shields.io/badge/status-stable-2FB87A?style=flat-square&labelColor=0A0B0D">
  <a href="https://github.com/giftedloser/Canopy/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/giftedloser/Canopy?style=flat-square&label=release&color=2FB87A&labelColor=0A0B0D"></a>
  <img alt="Platform: Windows" src="https://img.shields.io/badge/platform-Windows-2FB87A?style=flat-square&labelColor=0A0B0D">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-2FB87A?style=flat-square&labelColor=0A0B0D"></a>
  <a href="https://loserlabs.dev/canopy"><img alt="loserlabs.dev/canopy" src="https://img.shields.io/badge/site-loserlabs.dev%2Fcanopy-2FB87A?style=flat-square&labelColor=0A0B0D"></a>
</p>

<p align="center"><img src="docs/images/dashboard.jpg" alt="Canopy dashboard: user, computer and group counts, locked-account alert, user status and operating system breakdown" width="900" /></p>

## Why Canopy

Help desk work in Active Directory means bouncing between dated consoles for basic tasks. Canopy is one fast Windows app for users, computers, groups, OU structure and on-demand security and hygiene reports, scoped to just the OUs you work in.

Reads use your Windows session. Writes ask for elevation every time.

## What it does

### Work the directory fast

- Browse users, computers and groups with search, filters, sorting and paging
- Open detailed object views without leaving the main workflow
- Scope the app to the OUs you work in
- Jump anywhere with the command palette

### Stay on top of it

- Dashboard cards drill into the exact users, reports, groups or computers behind each number
- Reports are grouped into security, identity, device and group sections
- Reports cover locked accounts, privileged accounts, stale privileged accounts, service accounts, delegation, SPN exposure, SIDHistory, old passwords, stale computers, outdated OS versions, empty groups, large groups, nesting depth and more
- Refresh pulls live directory state for the view you're on, without reloading everything
- Launch at startup from Settings

### Feel native

- A native desktop app built for daily admin work
- Routes and charts load as you need them
- Connection-scoped in-memory caching with bounded TTLs, so repeat views are fast without going stale
- Keyboard-friendly navigation throughout

## Screenshots

| User details | Directory |
| --- | --- |
| <img src="docs/images/user-detail.jpg" alt="User detail sheet with identity, organization, contact and account fields" /> | <img src="docs/images/directory.jpg" alt="OU tree with the contents of the Sales OU" /> |
| **Reports** | **A report** |
| <img src="docs/images/reports.jpg" alt="Report catalog grouped into security, identity, device and group sections" /> | <img src="docs/images/report-open.jpg" alt="Locked accounts report with export to CSV" /> |

Screenshots use the built-in demo directory, a fictional company. Run `npm run dev` and open the app in a browser to try it.

## Install

Download Canopy 1.1.0:

- [MSI installer](https://github.com/giftedloser/Canopy/releases/download/v1.1.0/Canopy_1.1.0_x64_en-US.msi)
- [Setup executable](https://github.com/giftedloser/Canopy/releases/download/v1.1.0/Canopy_1.1.0_x64-setup.exe)
- [All releases](https://github.com/giftedloser/Canopy/releases)

| Needs | |
| --- | --- |
| Windows | Windows 10 or 11 |
| Directory | A domain-joined PC with Active Directory access |
| PowerShell | Windows PowerShell 5.1 or later |
| RSAT | The Active Directory module |
| Runtime | WebView2 |

Install the Active Directory module if you don't have it:

```powershell
Add-WindowsCapability -Online -Name Rsat.ActiveDirectory.DS-LDS.Tools~~~~0.0.1.0
```

Launch Canopy and it connects with your Windows session. It asks for elevation only for writes such as password resets, unlocks, group membership changes and moves.

## Build from source

Needs Node.js 20+, npm 10+ and stable Rust.

```bash
npm install
cargo check --manifest-path src-tauri/Cargo.toml
npm run tauri:dev
```

To work on the interface without a domain, run `npm run dev` and open it in a browser. Outside Tauri, dev builds answer from a fictional demo directory (`src/lib/demo.ts`); production builds leave it out.

To build the installers:

```bash
cargo install cargo-about --version 0.9.3 --locked --features cli
npm run tauri:build
```

They land in `src-tauri/target/release/bundle/`.

## Under the hood

Tauri 2 and Rust for the backend, which runs every directory call through PowerShell. React 19 and TypeScript for the interface, with TanStack Query and Table, Zustand and Radix UI.

```text
.
├── src/          React interface
├── src-tauri/    Tauri and Rust backend
├── docs/         Project documentation
└── .github/      CI and community templates
```

More in [Architecture](docs/architecture.md), the [Development guide](docs/development.md), [Troubleshooting](docs/troubleshooting.md) and the [Release process](docs/releasing.md).

## Security

Canopy keeps reads easy and writes explicit:

- Reads use the current Windows session; writes require an elevation prompt
- Admin credentials pass to PowerShell through standard input, per operation. They never appear in script text, temp files or logs, and they're never stored
- PowerShell scripts are fixed text, and every value reaches them as JSON data, so names and paths from the directory can't inject commands
- Report types are allowlisted in the backend
- The app runs under a strict content security policy with no shell access from the interface
- Cached data stays in memory, scoped to the connected domain, server and user

Canopy was audited and hardened in November 2026. Tests run on Windows in CI, and dependencies are audited weekly. More in the [security model](docs/security-model.md) and [SECURITY.md](SECURITY.md). Report a vulnerability privately through **Security → Report a vulnerability**.

## Contributing

Pull requests are welcome under the same MIT license. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © 2026 Marshall Jarvis (giftedloser)
