---
"@linked.cm/profile": patch
---

Fix the build with `@_linked/auth` 4.1.0, which removed `withAuthRetry`. The profile-picture upload still refreshes an expired token and sends once more after a 401, and now stops when the user signs out or changes meanwhile, so a picture never lands in another account. Requires `@_linked/auth` ^4.1.0.
