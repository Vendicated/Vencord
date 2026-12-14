# Structural compatibility maintenance

The loader checks the installed executable's actual call graph, ABI and layouts. Version strings label samples; they do not authorize injection. Executable and checker SHA-256 hashes key cached results. A changed executable or updated checker causes a fresh scan.

## Reviewed compatibility variants

| Observed change | Validated adapter or locator | Rejection rule |
| --- | --- | --- |
| Sentry Arc constructor used a different register | Two reviewed initializer forms locate the shutdown payload after both reference counts | Missing, truncated, changed or ambiguous initializers fail; regression fixtures cover both forms and rejection cases |
| SVG assets added `conjure:home` | Asset-table path grammar accepts a colon; SVG draw candidates still undergo the complete ABI/layout checks | No unique validated table/draw outcome fails; no placeholder icons are substituted |
| Pending-delete code has multiple possible loaders | Validate each candidate's downstream delete graph and deduplicate equivalent results | Multiple distinct results fail |
| Native settings/theme methods gained a wrapper | Follow a bounded wrapper while retaining the page-offset, style anchor and argument checks | Unvalidated wrapper or layout fails |
| Canary READY parsing no longer exposes the old mutable source | Identify the unique five-argument reader constructor with formal pointer/length origins; runtime validates bounded UTF-8 JSON before observing it | This adapter observes READY only; it does not pretend to implement arbitrary READY rewrites |
| Canary command matcher expanded from seven to nine arguments | Decode the reached stack arguments and select separate exact seven/nine-argument detours; preserve the added context/flag words and shifted internationalization pair | Unknown/eight/ten-argument layouts fail; an instruction-decoder fixture exercises seven/nine acceptance and other-layout rejection |
| Canary person menu changed to a compact model | Follow its immediate caller, prove the same target ID reaches the builder, and validate the standard MenuItem Vec-to-iterator mapper | Wrong stride, field ordering, ABI, input mutation or ambiguous conversion fails |

These adapters are compiled into the normal runtime, so later executables with the same verified structures can work without a version-list update. Additional manual discoveries belong here alongside their locator/runtime changes and regression evidence. Nothing learns or rewrites executable code speculatively at runtime.

## Repeatable offline evidence

Build the native compatibility target, then run from the checkout:

```powershell
python scripts/phoenix/check-compatibility.py --checker native/phoenix/target/dev-fast/phoenix_compatibility.exe --output PATH_TO_EXISTING_REPORT_DIRECTORY PATH_TO_CLIENT_EXE [OTHER_CLIENT_EXE ...]
```

The script never launches clients. It records an individual report/log for each executable/checker hash pair and a matrix of actual checks, dependency skips, failure reasons and affected features. Preserve previous matrix outputs when comparing updates. A skipped dependent check is not an additional locator failure. No messages, account tokens or screenshots belong in this evidence.

For each new failure: reproduce offline, trace its actual call/data flow in IDA, validate uniqueness and the complete ABI/layout, add the smallest reviewed adapter and a positive/negative regression fixture, then rerun all available channel samples. A passing offline scan remains distinct from the human-run plugin/UI tests.

## User recovery

Critical failures prevent injection and open the independent recovery/updater window. Optional failures also offer Continue or suppressing the exact current failure. Passing repaired checks clear their suppression; a later recurrence warns again. Logs retain the exact check, reason and feature rather than only saying a version is unsupported.
