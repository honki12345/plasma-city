## Summary

- Explain the change and why it is needed.

## Testing

- [ ] `scripts/remote-test --pr <N>` PASS for the head commit (runs the tests
      this change affects; the full suite runs nightly, see AGENTS.md
      "Testing before merge")
- [ ] `make check`
- [ ] `make check-docs` if docs, navigation, or links changed
  > **Note:** `docs/` is authored for a Mintlify site, not for direct GitHub viewing. Use extensionless page links (e.g. `/tutorials/01-beads`, not `/tutorials/01-beads.md`). If something looks broken on GitHub but works on the live site, that's intentional.
- [ ] `scripts/remote-test --full` (or wait for the nightly run) if you want
      integration coverage before merging a runtime, controller, or workflow
      change

## Checklist

- [ ] Linked an issue, or explained why one is not needed
- [ ] Added or updated tests for behavior changes
- [ ] Updated docs for user-facing changes
- [ ] Called out breaking changes or migration notes
