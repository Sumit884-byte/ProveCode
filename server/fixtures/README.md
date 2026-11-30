# Hidden test fixtures: not stored here

PROVECODE-FIXTURE-README-MARKER (the security tests check this file can't be served by the Vite dev server).

**Don't put real hidden tests in this directory.** The repository is public, and everything in this directory except this README is git-ignored as a safety net.

- **Real hidden fixtures** live **outside the repository**, in a private store. The future server (roadmap Phase 3) will load them from the directory named by the server-only environment variable `PROVECODE_HIDDEN_DIR`. That variable must never be a `VITE_` variable, and it must never be read by code in `src/`.
- **Tests** use a synthetic, public fixture: `tests/fixtures/prob-001.hidden.synthetic.json`. Its values aren't secret and must never be reused as real hidden tests.
- **The demo cases** that were once in `server/fixtures/prob-001.hidden.json` have been shown publicly, so treat them as public too.

## Format

```json
{
  "problemId": "prob-001",
  "cases": [
    { "id": "h-1", "kind": "hidden", "visibility": "hidden", "args": ["[1, 2]"], "expectedOutput": "2", "note": "why it exists" }
  ]
}
```

`args` holds one JSON value per parameter, as in `SuiteCase` (`src/verification/suite.ts`). Check a fixture with `validateSuite(withHiddenCases(publicSuite, cases))`.

Once a build exists, `npm run check:leaks` scans `dist/` for fixture contents. To include real fixtures in the scan without printing their values, set `PROVECODE_HIDDEN_DIR`.
