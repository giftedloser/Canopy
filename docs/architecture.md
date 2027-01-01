# Architecture

## Overview

Canopy is a Tauri desktop application with a React frontend and a Rust backend.
The frontend is responsible for routing, state management, caching, and UX. The backend owns the security boundary around PowerShell execution and Active Directory access.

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
- Query persistence is scoped to the active user, server, and domain context
- The top refresh action refetches relevant query families instead of all data globally

## Backend

The backend is implemented in Rust and exposed through Tauri commands.

Primary backend responsibilities:

- Discover and validate the Active Directory connection context
- Run read-only PowerShell directory queries
- Gate write operations behind explicit credentials
- Validate input shape and pass every value to PowerShell as JSON data, never as script text
- Return JSON payloads that the frontend can parse consistently

## Read Path

The read path is optimized for low-friction access:

1. The frontend calls a Tauri command with the selected domain controller context.
2. The backend validates input shape and sends the values to a fixed PowerShell script as one JSON object.
3. Read-only PowerShell commands run through a shared session to avoid per-read process startup cost.
4. If the shared read session fails, the backend falls back to the original isolated one-shot execution path.
5. Results are returned as JSON and cached with bounded TTLs based on query type.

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

- In-memory query caching for navigation smoothness
- Connection-scoped persisted query storage with per-query expiration windows
- Targeted refetch on user-triggered refresh

The goal is to feel immediate for normal navigation while still allowing administrators to refresh live directory state when needed without keeping stale results around all day.
