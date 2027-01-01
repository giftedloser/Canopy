# Security Model

## Principles

Canopy is built around a simple rule:

- Read operations should be easy and low-friction.
- Write operations should be explicit, elevated, and short-lived.

## Read Operations

Read operations use the current Windows session and the selected domain controller context.

Properties of the read path:

- No credential prompt for normal lookup workflows
- Lists and counts come from a copy of the directory in memory, read over LDAP. It is dropped when the app closes and never written to disk
- LDAP connections sign in as the current Windows user, and are signed and encrypted. Canopy only searches over LDAP
- Values in an LDAP filter are escaped, so names from the directory can't change the query
- PowerShell answers instead when LDAP does not
- Read-only PowerShell session reuse for faster repeated queries
- Automatic fallback to isolated one-shot PowerShell execution if the shared session misbehaves

## Write Operations

Write operations require explicit elevation and remain isolated from the read worker.

Examples:

- Resetting user passwords
- Unlocking accounts
- Enabling or disabling users and computers
- Creating users and groups
- Editing group membership

Properties of the write path:

- The user must approve elevation for each action
- The preferred username may be stored for convenience
- Passwords are never persisted
- Each write request builds its own credentialed PowerShell execution context
- The password reaches PowerShell on standard input, never in script text, temp files or cmdlet parameters, so script block and module logging cannot record it

## Values Are Data, Never Script Text

Every PowerShell script Canopy runs is fixed text. Values never enter it:

- Each value travels in one JSON object on standard input, and the script reads it with `ConvertFrom-Json` into `$params`.
- The elevated password and any new account password travel on standard input outside the JSON, and become SecureStrings without passing through a cmdlet parameter.
- Search terms reach AD filters as variables the AD module resolves (`Name -like $canopySearchTerm0`), never as filter text.

Because nothing is escaped, quotes, curly quotes, parentheses, semicolons and backticks in names, OU paths and passwords are plain data. New-user and reset passwords accept any character.

The backend still checks shape before sending values:

- SAM account names: letters, digits, `-`, `_` and `.` only
- Distinguished names: not empty, contain `=`, no line breaks
- Other text: length limit, no line breaks or null characters
- AD filter expressions: no variables, subexpressions or statement separators
- Report types and editable user properties: fixed allowlists

## Reporting and Disclosure

If you find a flaw in any of the above assumptions, follow [../SECURITY.md](../SECURITY.md) and avoid posting exploit details publicly.
