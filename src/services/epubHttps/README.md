# HTTPS EPUB loading

The reader fetches remote EPUBs with bounded retries and a 100 MiB input limit. The background script handles download events separately. See [download handoff and recovery](../../../docs/DOWNLOAD_RECOVERY.md) for the relationship between automatic opening, previews and exports.
