# Security Policy

## Privacy-First Architecture

CullDesk is designed as a **100% local-first offline tool**:

- The Web Studio processes photos exclusively inside local browser RAM and a local Web Worker. No photos, thumbnails, EXIF headers, or analytics are ever uploaded to any server.
- The CLI operates strictly on local filesystem paths and performs **non-destructive** triage (moving rejected files into `_culldesk_rejects/` or generating shell/batch scripts — never `rm -rf`).

## Supported Versions

| Version | Supported |
| ------- | --------- |
| `0.1.x` | Yes       |

## Reporting a Vulnerability

If you discover a security issue (for example, shell-quoting bugs in generated cleanup scripts, path traversal in CLI scanning, or parser crashes on crafted JPEG/EXIF files), please report it privately via [GitHub Security Advisories](https://github.com/xixihhhh/culldesk/security/advisories/new) instead of opening a public issue.

We aim to acknowledge reports within 48 hours and release a patch promptly.
