# Security policy

## Supported versions

| Version | Supported |
| --- | --- |
| `1.0.x` | Yes |
| `< 1.0.0` | No |

## Reporting a vulnerability

**Please don't open a public issue for a vulnerability.** Report it privately through GitHub: **Security → Report a vulnerability** on this repository. You'll get a reply within 7 days, and credit if you'd like it.

## High-priority reports

1. Credential leakage or credentials kept longer than needed, in memory, on disk or in logs.
2. PowerShell injection through any input, including directory data.
3. Write actions that run without the elevation prompt.
4. Sensitive directory data cached on disk.
5. Unsafe defaults in write or elevation workflows.

## Security design goals

1. Read operations use the current Windows session.
2. Write operations require an explicit elevation prompt and use those credentials only for that action.
3. Credentials never appear in script text, temporary files or logs.
4. Values reach PowerShell as data, never as code.
