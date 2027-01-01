# Changelog

All notable changes to this project will be documented in this file.

## [1.3.3] - 2027-01-01

Canopy asks Active Directory for less.

### Changed
- Reports that read AD each time run only when someone opens or refreshes them, or makes a change in Canopy. One left open no longer runs again by itself
- With OUs picked in Settings, those reports search only those OUs. Groups are still read from the whole domain, so nested admin rights are found
- When LDAP is blocked, each PowerShell report reads only the fields it shows and, where it can, only the accounts it lists

### Removed
- The report on user accounts with SPNs. The service accounts report and the service names on a computer stay

## [1.3.2] - 2027-01-01

### Fixed
- The reports on admins, service accounts, nested groups and disabled people in groups could leave out someone for a few minutes after a group or account was added, moved or renamed. They read groups and people from AD each time now
- An OU in Settings that was renamed or deleted made lists and reports look empty. They say which one is gone now, and Settings has a button to remove it
- When a page could not be refreshed, it kept the old rows without saying so
- A folder made in the last few minutes could look empty when opened
- Groups that are members of each other could change depth between runs of the nested groups report

## [1.3.1] - 2027-01-01

Every report is fast now. The slowest ones took minutes on a big domain and finish in about a second.

### Changed
- The other twelve reports read over LDAP too, and ask only for the accounts that match. If LDAP is blocked, they run through PowerShell as before
- Nested groups are listed by name

### Fixed
- The report on disabled people who are still in groups could come back empty
- Password age is counted from the exact time, so a few ages change by one day

## [1.3.0] - 2027-01-01

Canopy is much faster. It reads people, computers and groups over LDAP when it connects and keeps them in memory until it closes.

### Added
- Lists, search, sorting, counts and ten of the reports are answered from memory
- A check for new lockouts every 30 seconds while Canopy is on screen, and a full read every 3 minutes
- Searching computers by part of an IP address, such as `10.4.`
- A clear message when the Active Directory PowerShell module is missing

### Changed
- Computer lists show at once, and the IP addresses follow
- A long report no longer holds up opening a person
- A person's groups now include the primary group, such as Domain Users
- If LDAP is blocked, Canopy reads through PowerShell as before

### Fixed
- Group member counts were blank
- The large groups report was always empty
- A person's groups could show without their type and scope

## [1.2.0] - 2026-12-31

A new look and rebuilt screens. Everything 1.1.0 could do is still here, and saved OU scope, admin username and theme carry over.

### Added
- The home screen draws the directory as tree rings. Each band is an OU, and a locked account is a red knot
- Unlock buttons beside the locked accounts on the home screen, and a list of whose passwords run out next
- A line at the top of each user that says whether anything on the account stops them signing in
- Run all reports at once, with a row count beside each
- Export to CSV from a folder in Directory
- A theme picker, and an option to follow Windows
- A demo build (`npm run demo:build`) that uses a made-up directory and never reaches a real one
- Frontend tests and lint, both run in CI

### Changed
- New app icon, with small sizes drawn separately. The setup exe uses it too
- The themes are now Birch, Walnut, Ebony and Pine. New installs open in Ebony
- Fonts are Familjen Grotesk and Atkinson Hyperlegible Mono
- Pages moved from a sidebar to the top bar
- Quick unlock and quick reset are one search box on the home screen. It still reaches the whole domain, whatever the OU scope
- The group watched on the home screen is a setting instead of a fixed name. Set it once in Settings after updating
- The smallest window is 900 x 600

### Fixed
- Sorting users or computers by status no longer fails
- Group type and scope show as words instead of numbers
- The home screen counted passwords running out in 14 days but opened a 7 day report. Both now use 14 days
- A failed home screen lookup shows an error instead of zero locked accounts
- Names with a comma stay whole, and accented names in folder paths read correctly
- Computers and groups can be removed from a group, not only people
- The past support report reads the version format AD uses and has current end dates

### Security
- Updated serde_json to 1.0.158, which fixes RUSTSEC-2026-0649, RUSTSEC-2026-0650 and RUSTSEC-2026-0659

## [1.1.0] - 2026-12-06

A visual pass so Canopy matches its loserlabs.dev art and the new logo. Features and behavior are unchanged.

### Changed
- New app icon: the dithered Canopy tree from loserlabs.dev on the site's dark green plate. `src-tauri/icons/source.png` is the 1024px master; every Tauri icon and the favicons are generated from it
- The sidebar wordmark is the tree mark plus "Canopy" in Geist SemiBold with tight tracking. The collapsed sidebar shows the mark instead of "C"
- Fonts are now Geist and Geist Mono, bundled locally through Fontsource (`@fontsource/geist`, `@fontsource/geist-mono`). Plus Jakarta Sans, JetBrains Mono and Comforter are removed. The Geist SIL Open Font License texts ship in `licenses/fonts`
- Rebuilt the color tokens from the site palette. Dark: background #0A0D0C, text #ECEFED, accent #2FB87A. Light: the site's Canopy paper #E9EEE6 and ink #0F1A14, with the accent darkened to #1B6E48 so accent text stays WCAG AA. Midnight and Forest move to the same green family
- The sidebar dot grid is replaced by a 1-bit ordered-dither texture in the style of the site art
- The window opens on the dark background, so there is no white flash at launch
- One type scale (11, 12, 13, 14, 16, 22 and 28 px), one 1px border weight, 6px corners on controls and 8px on cards, dialogs and sheets
- Section labels use the site's Geist Mono uppercase style
- Every page shares the same empty, loading, error and not-connected states
- Keyboard focus shows a 2px accent ring on every control. Hover, active and disabled states are consistent, and disabled controls show a not-allowed cursor
- Text meets WCAG AA contrast in all four themes

### Removed
- Decoration that carried no meaning: the rainbow icon colors on stat cards, reports, groups and search results, gradient chart bars, glow shadows and filters, the striped alert background, card lift on hover, row and card entrance animations, and the pulsing connection dot
- The macOS ⌘ hint on the search button. It now shows Ctrl K

### Fixed
- The Directory page no longer crashes when it's the first page loaded

### Dependencies
- react 19.3.1
- react-dom 19.3.1
- @types/react 19.3.3
- tailwind-merge 3.7.3

## [1.0.4] - 2026-11-30

### Security
- The elevated admin password no longer appears in script text, temp files or PowerShell logs. PowerShell reads it from standard input and builds the credential itself, so script block and module logging cannot record it (C1)
- Every PowerShell script is now fixed text, and every value reaches it as JSON data. Curly quotes, parentheses, semicolons and backticks in names, OU paths and directory data can no longer change what a script does (C2)
- Added a content security policy and removed the unused shell `open` and `execute` permissions (C3)
- Cached directory data stays in memory and is dropped when Canopy closes. Earlier versions kept it in WebView2 local storage on disk for up to six hours; 1.0.4 deletes that cache the first time it runs
- Updated dependencies with security fixes, including react-router, vite, postcss, quick-xml, cookie, url, anyhow and tokio

### Added
- Fictional Lakeside Outfitters directory for browser development and README screenshots; production builds exclude demo data
- Windows CI runs Rust tests, formatting checks and strict Clippy, including the PowerShell regression tests

### Fixed
- Report tables display formatted date and time instead of Windows PowerShell `/Date(...)/` values
- Resolved the Zod oversized-collection validation advisory (GHSA-mrhx-c7xc-m3w5) by updating to 4.6.7
- Formatted Rust sources and resolved strict Clippy findings
- New-user and reset passwords can contain any character, including `;`, `|`, `&`, `"` and backticks
- Temp scripts use the `canopy_` prefix instead of `fuzzydir_`

### Changed
- Set Marshall Jarvis (giftedloser) as the package author, installer publisher and copyright holder
- Plus Jakarta Sans, JetBrains Mono and Comforter now ship inside the app instead of loading from cdn.jsdelivr.net and fonts.gstatic.com, so the content security policy can block remote fonts. Their SIL Open Font License texts ship in `licenses/fonts`

## [1.0.3] - 2026-04-15

### Changed
- Refined the dashboard quick-action cards again so the unlock and reset flows use cleaner spacing, shorter card height, and theme-aware action buttons
- Moved the password-change option into the reset card action row so it reads as part of the final reset action instead of the password field

## [1.0.2] - 2026-04-15

### Changed
- Refined the dashboard quick-action cards with cleaner vertical layout, clearer field labels, and stronger action hierarchy
- Clarified that dashboard quick unlock and password reset actions are directory-wide tools and accept SAM, `DOMAIN\user`, or UPN-style identities

### Fixed
- Command palette search now respects the active OU scope instead of querying outside the selected directory context

## [1.0.1] - 2026-04-15

### Changed
- Expanded user, computer, and group search coverage so command search, grid filters, and picker dialogs match more real admin lookup patterns
- Added an optional `require password change at next login` toggle to every user password reset flow while keeping the default behavior off
- Tightened dashboard quick actions and shared search copy so accepted identity formats are clearer in the UI

### Fixed
- Command palette object results now open the selected user or computer detail view instead of only navigating to the page
- User unlock actions remain available even when lockout state appears stale, and password resets explicitly respect the chosen logon-change behavior
- Refined shared hover, focus, and press interactions across tables, cards, search surfaces, and context menus for a more polished feel

## [1.0.0] - 2026-04-14

### Added
- Added a troubleshooting guide covering RSAT, WebView2, connection failures, elevation prompts, and refresh guidance for live AD testing

### Changed
- Promoted the application metadata, installer versioning, and repository release metadata to `1.0.0`
- Tightened release documentation so version bumps, lockfiles, and RC handling are documented consistently

### Fixed
- Aligned architecture, security, and README language with the current bounded cache behavior and connection-scoped persistence model

## [0.1.6] - 2026-04-12

### Changed
- Moved Users and Computers grids onto backend paging and sorting instead of full snapshot sorting in the frontend
- Rebalanced query freshness and persisted cache lifetimes so directory data stays fast without remaining fresh indefinitely
- Made report catalog validation run with capped concurrency for faster audit passes

### Fixed
- Reduced Groups page latency by avoiding exact member-count work during normal browsing and hydrating visible counts separately
- Normalized query and cache-key handling across command search, groups lookup, and object grids
- Cleaned up Tauri invoke imports so production builds no longer emit the mixed static/dynamic `@tauri-apps/api/core` warning

## [0.1.5] - 2026-04-12

### Changed
- Refined the sidebar Canopy wordmark with the Comforter font, centered expanded layout, and a compact collapsed `C` state
- Removed extra sidebar divider lines and cleaned up header spacing so the wordmark fits without clipping

### Fixed
- Improved Users page search handling for username, `DOMAIN\user`, and UPN-style lookups
- Corrected sidebar wordmark overflow so descenders and collapsed alignment render cleanly

## [0.1.4] - 2026-04-12

### Added
- Added a read-only user attribute viewer tab with copy-friendly populated fields

### Fixed
- Restored user group membership display in the details sidebar with a `MemberOf` fallback path
- Corrected stale privileged account reporting so disabled privileged accounts are excluded again
- Increased search-field icon contrast and left padding to prevent placeholder overlap in icon-backed inputs

## [0.1.3] - 2026-04-06

### Added
- Expanded the reports catalog with AD-native security, identity, device, and group hygiene reports
- Added privileged account, service account, delegation, SPN, SIDHistory, adminCount, stale computer, outdated OS, and nesting-depth reporting

### Changed
- Organized the Reports page into light scan-friendly sections for security, identity, devices, and groups

### Fixed
- Tightened service-account output to include supported encryption details
- Scoped stale privileged account reporting to enabled privileged users for cleaner signal

## [0.1.2] - 2026-04-01

### Added
- Standardized right-click context actions for users, computers, and groups
- Shared action dialogs for moving AD objects between OUs and adding users to groups
- Backend move operations for user and computer objects

### Changed
- Group member actions now route through a more consistent context-driven flow

### Fixed
- Dashboard user-status donut tooltip now layers above the center total overlay
- User, computer, and group actions now refresh the relevant cached views after changes

## [0.1.1] - 2026-03-31

### Changed
- Added a frameless custom Tauri title bar with integrated minimize, maximize, close, drag, and double-click maximize behavior
- Improved input-field behavior across credential, settings, search, and password flows to prevent overlapping placeholder and autofill text
- Polished the dashboard donut chart to remove the stray focus outline and active-sector hover artifact

### Fixed
- Hardened the custom window shell capability configuration so the title bar controls and drag behavior work reliably in packaged builds

## [0.1.0] - 2026-03-30

### Added
- Initial public release of the Canopy desktop application
- Windows-native Active Directory dashboard, directory browser, and report workflows
- Read-only integrated-auth directory access with on-demand elevation for write actions
- Persistent day-scoped read caching, dashboard lazy loading, and paginated object grids
- Settings for launch-at-startup, OU scoping, and preferred elevation username
- Open-source repository documentation, MIT licensing, GitHub templates, and CI
