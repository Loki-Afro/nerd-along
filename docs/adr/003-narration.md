# ADR 003 — Narration and playback

**Status:** Accepted

## Context

Hints must link to their source articles. The concept requires an offline mode without a local AI model and leaves natural narration and automatic playback open.

## Confirmed scope

The first prototype includes optional AI-written narration. It keeps Wikipedia excerpts available for discovery and device speech in offline mode. Each hint retains the source article link.

## Decision

Make the integration user-configurable. The settings accept a complete HTTPS Chat Completions-compatible endpoint, a model identifier, and an optional bearer token stored in the device's secure credential store. The app asks the user to enable this integration explicitly. It sends the article title, language, and excerpt to the configured endpoint.

## Consequences

- Live excerpts remain available when the provider fails or its request times out. Offline hints read the downloaded excerpt locally.
- Android attempts device speech during active outings in audio mode and presents a background Play notification. iOS presents a Play notification when backgrounded. Device speech uses the operating system's configured voice. A downloaded system voice is needed for offline audio where the platform requires one.
- The user chooses where their excerpt is sent and is responsible for configuring a reachable endpoint with appropriate credentials. Generated recaps are labeled and link to the original source.
