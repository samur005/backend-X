# Subscription palette image

The palette is layered over the immutable production backend. The frontend source is [frontend-X@1269796](https://github.com/samur005/frontend-X/commit/1269796f3cd6cdd093c386f6c8cc4496f065c6f5). The recipe checks the frontend archive and packaged validator files before pushing the versioned amd64/arm64 image. It does not publish to the `3` or `latest` tags.
