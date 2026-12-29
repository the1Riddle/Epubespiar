# Firefox add-on validation in CI

The [Extension audit workflow](../.github/workflows/extension-audit.yml)
runs Mozilla's `addons-linter` on the **packaged Firefox ZIP** after the
production builds and ZIP size checks. It uses a pinned, one-off tool command:

```bash
pnpm dlx addons-linter@10.15.0 epubespiar-firefox.zip --output=json > addons-linter-report.json
node scripts/check-firefox-lint.mjs addons-linter-report.json
```

The tool is deliberately **not** included in `dependencies` or
`devDependencies`, and does not change the shipped extension's size. You can
also run the globally installed `addons-linter` command locally. When running
the linter directly, it will still print the known generated-code warnings;
the CI gate is what verifies and classifies them.

## Firefox add-on ID

The build reads `FIREFOX_MANIFEST_EXT_ID` when generating the manifest. The extension audit uses the configured secret when available. Fork PRs and test jobs without that secret use `Epubespiar@temporary`. A temporary ID is for testing only. Build release packages with the registered ID to keep the installed extension’s identity and data.

To reproduce the CI test build locally on Linux or macOS, run the following before the lint commands above.

```sh
FIREFOX_MANIFEST_EXT_ID=Epubespiar@temporary pnpm build
node scripts/verify-build.mjs
(cd dist/firefox && zip -q -9 -r -FS ../../epubespiar-firefox.zip .)
```

The verifier rejects a missing Firefox ID. Keep private environment files and secret values out of Git and build logs.

## Warning policy

`scripts/check-firefox-lint.mjs` inspects Mozilla's JSON diagnostics:

- **Every linter error fails CI.**
- **Every unexpected warning fails CI.**
- The gate accepts one Vue static-template warning in
  `src/vue.js` after checking the diagnostic code,
  message, location and surrounding generated instructions.
- Every warning in the reader bundle fails CI.
- Notices are informational. Invalid reports and failed linter runs fail CI.

EPUB chapter markup passes through the browser's HTML Sanitizer API.

See [the gate tests](../tests/addons-linter-gate.test.mjs) for positive and
negative cases. For changes to this allowlist, inspect the actual packaged JS
and explain why the flagged library operation is safe before changing the
accepted patterns.
