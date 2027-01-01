<a href="https://loserlabs.dev/canopy"><img src=".github/header.png" width="100%" alt="Canopy: Active Directory for the help desk. A cut tree trunk whose rings are folders, with three locked accounts as red knots." /></a>

<p align="center">
  <img alt="Status: stable" src="https://img.shields.io/badge/status-stable-C3C9D0?style=flat-square&labelColor=000000">
  <a href="https://github.com/giftedloser/Canopy/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/giftedloser/Canopy?style=flat-square&label=release&color=C3C9D0&labelColor=000000"></a>
  <img alt="Platform: Windows" src="https://img.shields.io/badge/platform-Windows-C3C9D0?style=flat-square&labelColor=000000">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-C3C9D0?style=flat-square&labelColor=000000"></a>
  <a href="https://loserlabs.dev/canopy"><img alt="loserlabs.dev/canopy" src="https://img.shields.io/badge/site-loserlabs.dev%2Fcanopy-C3C9D0?style=flat-square&labelColor=000000"></a>
</p>

<p align="center"><img src="docs/images/dashboard.jpg" alt="Canopy home: three locked accounts with Unlock buttons beside the directory drawn as tree rings" width="900" /></p>

## Why Canopy

Help desk work in Active Directory means bouncing between dated consoles for basic tasks. Canopy is one fast Windows app for users, computers, groups, folders (OUs) and reports, limited to just the OUs you work in.

Reads use your Windows session. Every write asks for an admin account first.

## The rings

The home screen draws your directory as a cut trunk. Each band is a real OU, and a wider band holds more people. A locked account is a red knot, and the rings bend around it. Click a band to open that folder, or a knot to open that person.

## What it does

**Fix tickets**

- Home lists who is locked out, with Unlock on each row, and a search box for the person on the phone
- A user's panel says first whether anything on the account stops them signing in: locked, disabled, expired or password due
- Reset passwords, unlock, enable, disable, move, create users and groups, and change group members

**Find things**

- Search, filter, sort and page through users, computers and groups, and export any list to CSV
- Browse the OU tree and see what each folder holds
- Ctrl K finds any person, computer, group or page

**Keep it clean**

- Reports for security, people, computers and groups: privileged and unused admin accounts, delegation, SPNs, SID history, old passwords, computers past support, empty groups and more
- Run one report or all of them, and export the rows

**Set it up once**

- Limit Canopy to the OUs you work in
- Save the admin username to fill in for writes. Passwords are never saved
- Pick a group to keep an eye on from the home screen
- Open at sign-in

## Screenshots

| A person | A folder |
| --- | --- |
| <img src="docs/images/user-detail.jpg" alt="User list with one person open: sign-in state, dates and contact details" /> | <img src="docs/images/directory.jpg" alt="OU tree with the people in the Support folder" /> |
| **All reports** | **One report** |
| <img src="docs/images/reports.jpg" alt="Every report run, with a row count beside each" /> | <img src="docs/images/report-open.jpg" alt="Computers running a version of Windows that is past support" /> |

Four themes, each named for a wood: Birch, Walnut, Ebony and Pine. Ebony is the default, and Canopy can follow Windows instead.

<p align="center"><img src="docs/images/themes.jpg" alt="The home screen in Birch, Walnut, Ebony and Pine" width="900" /></p>

Every person, computer and domain in these pictures is made up. Run `npm run dev` and open the app in a browser to try the same directory.

## Install

Get the MSI or the setup exe from the [latest release](https://github.com/giftedloser/Canopy/releases/latest).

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

Launch Canopy and it connects with your Windows session. It asks for an admin account only for writes, such as password resets, unlocks, group changes and moves.

## Build from source

Needs Node.js 20+, npm 10+ and stable Rust.

```bash
npm install
cargo check --manifest-path src-tauri/Cargo.toml
npm run tauri:dev
```

To work without a domain, run `npm run dev` and open it in a browser, or run `npm run demo:build` for a desktop app. Both use a made-up directory (`src/lib/demo.ts`) and never reach a real one. Release builds leave it out.

Before a pull request:

```bash
npm run lint
npm test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
```

To build the installers:

```bash
cargo install cargo-about --version 0.9.3 --locked --features cli
npm run tauri:build
```

They land in `src-tauri/target/release/bundle/`.

## Under the hood

Tauri 2 and Rust for the backend. It reads people, computers and groups over LDAP and keeps them in memory while it runs, so lists, search and counts are instant. Reports read over LDAP too. Changes and single records go through PowerShell. React 19 and TypeScript for the interface, with TanStack Query, Zustand and Radix UI.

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
- Directory data stays in memory and is gone when Canopy closes. Nothing from the directory is saved to disk
- LDAP reads are signed and encrypted, and Canopy never writes over LDAP

Canopy was audited and hardened in November 2026. Tests run on Windows in CI, and dependencies are audited weekly. More in the [security model](docs/security-model.md) and [SECURITY.md](SECURITY.md). Report a vulnerability privately through **Security → Report a vulnerability**.

## Contributing

Pull requests are welcome under the same MIT license. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE) © 2026 Marshall Jarvis (giftedloser)
