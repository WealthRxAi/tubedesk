# Adding a real case study or quote to the site

The home page shows examples from a sample channel until there is a real result. To swap in a real one, add an
entry to `scripts/site-proof.json` and run `node scripts/build-site.mjs`. Nothing else needs editing.

## A result

Take the numbers from the app's own "Did it work?" verdict (Recent changes), at least 7 days after the fix.

```json
{ "channel": "The Unseen Map", "permission": true, "source": "TubeDesk, Did it work?, read 2026-12-23",
  "day": "2026-12-13", "what": "new titles on 9 videos", "days": 7,
  "before": 120, "after": 216, "restBefore": 4000, "restAfter": 4200,
  "titles": [["Short 31 FINAL", "Nafs Does Not Just Mean Ego"]] }
```

- `permission` must be `true`, and only after the channel's owner agreed in writing. `source` says where the numbers came from.
- `before` and `after` are views on the changed videos for the same number of days each side; `restBefore` and `restAfter` are the rest of the channel over the same days.
- Entries under 30 views in total, under 7 days, or missing permission or a source are left off the site by the build.
- With one usable result the sample section is replaced by "Real channels. Real numbers." A result that beat the rest of the channel by 15 points or more also appears under the main button on the home page.
- Results that fell are shown as falls. Do not leave them out.

## A quote

```json
{ "text": "…", "name": "First Last", "channel": "Channel name", "permission": true, "source": "email, 2027-01-03" }
```

## The compact card

`caseCard()` in `scripts/site-proof.mjs` is the small verdict card used for the three examples on the home page.
It takes the same fields as a result plus an optional `verdict` and `then`, and can be reused on any page.
