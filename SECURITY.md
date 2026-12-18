# Security

Bruma never connects to the internet and has no accounts or servers: your notes only live on your device.

## How it's protected

- **No network.** The app's content security policy (CSP) only allows its own files and talking to the native side: the UI can't load anything from outside or send data anywhere.
- **Minimal permissions.** Windows can only listen to app events and be dragged; they have no access to the file system, the shell or opening links.
- **Validated notes.** The native side (Rust) checks every save: format, size limits (10,000 characters per note, 5,000 notes) and allowed values. A damaged file is never overwritten.
- **Private files.** `notes.json` is written atomically with `600` permissions (your user only) plus a `.bak` copy.
- **Verifiable installers.** The Mac `.dmg` is signed and notarized by Apple. Windows and Linux installers are built by GitHub Actions from this code, and every release publishes their SHA-256 fingerprints.

## Supported versions

Only the latest release receives fixes.

## Reporting a vulnerability

Please **don't open a public issue**. Use **Security → Report a vulnerability** on this repository (private report). I'll answer as soon as I can.
