# Architecture

The common application is packaged in both hosts. [ADR 0001](adr/0001-local-app.md) covers the platform choice. [ADR 0002](adr/0002-sync.md) records the approach to offline editing and synchronization.

## Boundaries
The built-in HTTPS origin is https://diary.local/. Only the packaged page may invoke the [bridge](BRIDGE.md). The web layer uses local ES modules, IndexedDB and WebCrypto. The native hosts own OS reminders, protected keys, credentials and the restricted Disk transport. User-entered text is escaped when inserted into markup. No remote scripts, fonts, frames or dynamic code are needed.

## Desktop appearance
The Windows platform flag enables an [appearance preview](adr/0003-desktop-appearance.md) in the shared UI. The web layer owns the local setting. Layout and palette switches leave the native bridge and synchronization formats unchanged.

## Consistency
Persist edits and their outgoing revisions atomically. Use a stable occurrence identity for a scheduled completion and a separate identity for each spontaneous event. Calculate counts from completed facts independently of display badges. Resolve concurrent versions explicitly. Reconcile scheduled notifications on startup and after relevant edits. Offline devices may notify before an update arrives.

## Verification risks
A real OAuth grant, offline conflict replay across native profiles, reminder delivery after reboot and clean-device recovery require integration checks. No cloud credentials are shipped.
