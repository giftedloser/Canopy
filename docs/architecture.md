# Architecture

## Overview

Canopy is a Tauri desktop application with a React frontend and a Rust backend.
The frontend is responsible for routing, state management, caching, and UX. The backend owns Active Directory access: LDAP for fast reads, and PowerShell for everything else.

## Frontend

Primary frontend responsibilities:

- Route-level UI for Home, Users, Computers, Groups, Directory, Reports, and Settings
- Query management through TanStack Query
- UI state through Zustand stores
- Optimistic or stale-preserving refresh behavior where appropriate
- Desktop-only feature wiring for autostart and Tauri command invocation

Key characteristics:

- Pages are lazy-loaded
- The tree rings are plain SVG, drawn in `src/lib/rings.ts` and `src/components/rings`. There is no chart library
- The demo directory is only in development and demo builds
- The interface's query cache is scoped to the active user, server, and domain context
- The top refresh action refetches relevant query families instead of all data globally

## Backend

The backend is implemented in Rust and exposed through Tauri commands.

Primary backend responsibilities:

- Discover and validate the Active Directory connection context
- Read people, computers and groups over LDAP and keep them in memory (`src-tauri/src/directory`)
- Run read-only PowerShell queries for single records, and for everything else when LDAP is not available
- Gate write operations behind explicit credentials
- Validate input shape and pass every value to PowerShell as JSON data, never as script text
- Return JSON payloads that the frontend can parse consistently

## Read Path

The read path is optimized for low-friction access:

1. The frontend calls a Tauri command with the selected domain controller context.
2. The backend validates input shape. Lists, search, counts and most reports are answered from the copy in memory. Reports on service accounts, delegation, SID history and memberships read what they need from AD over LDAP each time (`directory/reports.rs`).
3. If there is no copy and LDAP does not answer, the same values go to a fixed PowerShell script as one JSON object. Both ways return the same JSON.
4. Opening a record always uses PowerShell. Reads share one session and reports that fall back have another, so a long report does not hold up a person.
5. If a shared session fails, the backend falls back to an isolated one-shot run.

This keeps the app fast without weakening the write boundary.

## Write Path

The write path is intentionally more conservative:

1. The frontend requests elevation for a specific action.
2. The user provides privileged credentials in the elevation dialog.
3. Credentials are used for that operation only.
4. The backend starts PowerShell with fixed script text and sends the credential on standard input. The script builds the `PSCredential` from it, so the password never appears in script text, temp files or logs.
5. Credentials are discarded after the request completes.

Write operations do not use the shared read session.

## Caching and Refresh

Caching is layered:

- The backend holds one copy of the directory in memory, for the connected domain controller. It is never written to disk
- Every 30 seconds while Canopy is on screen it checks who is locked out. Every 3 minutes it reads everything again. The interface only asks again when something changed
- After a change, the backend reads that one record again
- Refresh reads everything now. If that fails the copy is dropped, and so is one older than 10 minutes, so old data never shows as new
- IP addresses are not in AD. They come from DNS after the list shows, and are remembered for 10 minutes
- The interface caches query results in memory for quick navigation

The goal is to feel immediate for normal navigation while still allowing administrators to refresh live directory state when needed without keeping stale results around all day.
