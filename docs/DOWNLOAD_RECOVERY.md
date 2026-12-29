# EPUB download handoff and preview recovery

## Opening a download

**Auto-open EPUBs** is off by default. With the setting on, the extension checks the HTTPS path, final filename and EPUB MIME type. It checks again when the filename arrives late. A text file such as `notes.epub.txt` stays in the browser.

The original transfer continues while the reader loads. Only the matching reader tab can confirm a successful open. If the original is still transferring at that point, the extension can cancel it. A file already on disk counts as exported, so the reader does not offer a duplicate export. Pausing a non-resumable transfer can interrupt it permanently.

## Saving an online copy

After an HTTPS download is intercepted and its book opens, **Download EPUB** exports the same parsed File through
the browser downloads API. The suggested filename uses the EPUB filename from the
URL when available and otherwise uses the book title. Unexported online books
retain the download action when reopened offline. Local imports do not offer it.

A completed reader download removes the book from **Online Books**. The library copy,
reading position and other collections are retained. Cancelled or interrupted downloads
keep their membership. If the reader closes during an accepted download, the next
reader session checks the browser download history for its final state.

When an intercepted HTTPS preview fails, no validated book is available. **Download with browser**
requests the original HTTPS resource and the server determines its contents and name.

The background verifies that the message comes from `reader.html` and that
its `file` query value is exactly the requested source URL. This permits
opaque URLs such as `/download/99021521` but rejects requests sent by content
scripts on unrelated websites.

A short-lived allowance plus a tracked download ID prevents the browser's own
download from being intercepted again when it emits `onCreated`, `onChanged`,
or a delayed filename/MIME update.

The reader checks the returned download ID via `downloads.search()`:
1. Initially the toolbar arrow is static and duplicate clicks are disabled.
2. **After 3 seconds without received bytes**, the arrow moves downward and
   pulses, with `prefers-reduced-motion` respected.
3. On the first received bytes or completion, the reader reports **started**
   (not **finished**), clears the animation, and lets the browser's downloads
   UI handle the remaining transfer.
4. On an interrupted download, the failure reason is displayed to the user.
5. If the browser still has not received data after approximately 90 seconds,
   the reader displays a *still waiting* notice, without cancelling the
   browser-owned download or inventing a successful transfer.

`downloads.onChanged` does not report `bytesReceived`; observing this field
requires `downloads.search()`.

## Recover from failed online previews

Preview fetching retries up to two times for transient failures, including
a response that starts with HTTP 200 but breaks **during streaming**.
Authorization or missing-file HTTP errors and resource-limit violations
are not retried indefinitely.

If an intercepted preview still fails, the reader keeps the source URL and
offers **Retry preview** and **Download with browser**. This avoids a mandatory
page reload and lets users attempt the normal download route.

**Check Downloads before retrying.** A one-use URL may fail on the second request even though the original browser download succeeded. Preview failure leaves that transfer alone. The recovery button requests the URL again and cannot renew an expired link.

## EPUB archive validation

Local files and fetched EPUBs share a 100 MiB input limit (shown as 100 MB).
The reader checks declared response sizes and counts streamed bytes before parsing.
JSZip handles ZIP parsing. Expanded sizes and entry counts are unrestricted,
so small compressed books can still exhaust memory during extraction.

The name **Online Books** is reserved for intercepted books awaiting export. Reopen one from the
shelf to save the stored bytes without contacting the source. A completed export
keeps the book in All Books and preserves its reading position. Local imports
also appear in All Books. Recently Opened shows the last 14 books on desktop
or 4 on mobile, regardless of how long ago they were opened.

## Test checklist

- [ ] Open an intercepted EPUB whose URL ends with `.epub`
- [ ] Open an intercepted EPUB from an opaque `/download/<id>` URL
- [ ] Start a fast download: no distracting arrow animation
- [ ] Delay the response for over three seconds: arrow animates
- [ ] Confirm first received bytes stop the animation
- [ ] Simulate network interruption: no false success message
- [ ] Retry preview after failed headers **and** failed body stream
- [ ] Confirm Chrome and Firefox don't re-intercept their own downloads
- [ ] Open the previously rejected EPUB using a real browser build
- [ ] Compare the compressed ZIP budgets for both browser packages

The listener tests in `tests/readiness-downloads.mjs` cover event ordering. Installed Firefox tests in `tests/firefox_download.py` cover interrupted, one-use and completed downloads. Additional unit coverage is in `tests/security-regression.test.mjs` and
`tests/download-regression.test.mjs`. The extension's Chromium smoke workflow
continues to cover reader rendering and EPUB asset sanitization.
