# Imported post author attribution

The November 2022 Ghost import assigned 113 older posts to the importing user, `andre-2`. Many were written or signed by others. Ghost requires at least one author. To keep unsigned posts free of an incorrect byline, they use two organisation accounts that the post template hides. The mapping also covers the October and November 2022 monthly updates, both credited only to Irene in the database copy.

`attributions.json` lists posts in publication order. Review each `authors` list against its verbatim `evidence`, especially the closing sign-off and any opening or contributor-section signatures. Closing signers come first, followed by an opening-note signer and section signers in their first-appearance order; names are de-duplicated. A team sign-off is not a person. People merely mentioned, interviewed, or quoted are not attributed. An unsigned post before 2022 uses `ruby-together`; one published in 2022 or later uses `ruby-central`. `expected_current_authors` was read from the September 15, 2026 database copy; the script checks live authors before editing.

## Counts

| Scope | Signed | Unsigned | Total |
| --- | ---: | ---: | ---: |
| Tagged 2022 imports | 80 | 33 | 113 |
| Two later monthly updates | 2 | 0 | 2 |
| All mapped posts | 82 | 33 | 115 |

Author counts below are posts per account across all 115 entries. A signed post can count for several people.

| Author slug | Posts |
| --- | ---: |
| `andre-2` | 80 |
| `irene` | 33 |
| `christoph-olszowka` | 23 |
| `stephanie-morillo` | 13 |
| `lynn-cyrin` | 9 |
| `david-rodriguez` | 2 |
| `joel-watson` | 1 |
| `colby-swandale` | 1 |
| `coraline-ada-ehmke` | 1 |
| `matthew-solt` | 1 |
| `ruby-together` (unsigned placeholder) | 21 |
| `ruby-central` (unsigned placeholder) | 12 |

`new-authors.json` creates exactly ten Contributor accounts. It uses reserved `.invalid` email addresses and contains no passwords or bios. Ghost content imports create locked users with random passwords; these accounts are for attribution and do not need login access. Contributor is also the role used on staff-limited sites.

| New account | Why it exists |
| --- | --- |
| Ruby Together (`ruby-together`) | Unsigned posts published before 2022 |
| Ruby Central (`ruby-central`) | Unsigned posts published from 2022 onward |
| Lynn Cyrin (`lynn-cyrin`) | Monthly-update closing signer |
| Joel Watson (`joel-watson`) | March 2017 closing signer |
| Stephanie Morillo (`stephanie-morillo`) | 2018–2019 closing signer |
| Christoph Olszowka (`christoph-olszowka`) | Ruby Toolbox section signer, also “Chris” |
| David Rodriguez (`david-rodriguez`) | 2019 Bundler grant-report signer; distinct from `david` |
| Colby Swandale (`colby-swandale`) | April 2021 section signer |
| Coraline Ada Ehmke (`coraline-ada-ehmke`) | Project Codes Of Conduct signer |
| Matthew Solt (`matthew-solt`) | Growing Ruby Together signer |

## Review before merge

**Approve the mapping and run the migration before merging the PR.** A push to `main` deploys the theme. The workflow packages the templates and assets. It does not run the migration. [Deploy workflow](../../.github/workflows/deploy-theme.yml)

Review the signatures and author order in `attributions.json`. All 113 evidence excerpts match text in the archived posts after normalizing whitespace. The [review notes](#review-notes) cover two first-name identifications and the treatment of section authors. Check the unsigned entries against their notes. The two organisation slugs are reserved for unsigned posts.

## Run the migration

1. Check the Ghost staff list against the ten accounts above. On the starting snapshot all ten are missing. Open **Settings → Migration tools → Universal import**, upload `new-authors.json`, and wait for the import to finish. Verify each name, slug, and Contributor role. If all ten accounts already match, proceed directly to the dry run setup.
2. Create a temporary custom integration. Export `GHOST_ADMIN_API_URL` (the site URL) and `GHOST_ADMIN_API_KEY` (the integration's `id:secret`) in your shell. From the repo root, run `cd import-posts/author-attribution`. The script needs Node 18 or later and uses no npm packages.
3. Run `node reattribute.mjs`. Check the site URL on the first line and review the table. The September copy yields `UPDATE: 95 | ALREADY: 20 | SKIP: 0`. A `SKIP` can indicate a post that an editor has changed. Resolve unexpected rows before applying. To use a reviewed copy of the mapping, pass `--file path/to/attributions.json` on both the dry run and apply.
4. Run `node reattribute.mjs --only may-2016-monthly-update --apply`. Verify in Ghost Admin that Lynn Cyrin appears first and Andre Arko second. Keep the backup file printed by this trial.
5. Run `node reattribute.mjs --apply`. Keep this backup **as well as the trial backup**. Each file covers only the updates planned for that invocation. Avoid simultaneous byline edits during the run. The script rechecks authors immediately before each write and verifies them afterwards. If a run stops partway, keep its backup, review a fresh dry run, and apply the remaining updates.
6. Run `node reattribute.mjs` again. With the full mapping applied, expect `UPDATE: 0 | ALREADY: 115 | SKIP: 0`. Delete the temporary integration when finished.
7. Merge the reviewed PR and check the deployed post headers. **May 2016 Monthly Update** should show Lynn Cyrin and Andre Arko in that order. **Growing Ruby Together** should show Matthew Solt. **Announcing Ruby Together** and **2022 News** should have no visible byline.

## Roll back

If the new theme is already live, restore the previous theme version before restoring the original authors. Use a temporary integration for the same site. Starting with the newest backup and ending with the single-post trial, substitute each backup's actual path for `BACKUP.json` in these commands.

```sh
node reattribute.mjs --rollback BACKUP.json
node reattribute.mjs --rollback BACKUP.json --apply
```

Review the dry run for each file. Rollback restores author order and skips a post if its current authors differ from that backup's target, including posts already restored. The ten imported accounts, post-history snapshots, and the title trim described below are outside the author rollback.

## Side effects

Tested end to end against a local Ghost 6.63.0 copy of the site (import, dry run, single-post apply, full apply, rollback, re-apply). Compared with a database backup taken beforehand:

- Ghost stores the ordered author list in `posts_authors`. Post content and tags stayed intact. For 94 of the 95 edited posts, every column in the `posts` row, including `updated_at`, kept its original value.
- The exception is `a-new-approach-to-documentation--ruby-api-`: its stored title ends with a space, and Ghost trims titles on every save, so that post's title loses the trailing space and its `updated_at` changes.
- Ghost saves one post-history snapshot (`initial_revision`, same content) for each post the first time it is edited.

## Review notes

- "Chris" in the 2020–2021 updates is mapped to Christoph Olszowka: each of those sections is the Ruby Toolbox maintainer report that Christoph signs by full name in the 2017–2019 updates.
- "Joel" (March 2017) is mapped to Joel Watson, listed as Ruby Together's treasurer in the December 2017 update.
- Contributor-section signers (Christoph, David, Colby) are credited as co-authors after the closing signers. Delete them from `authors` if you want only the closing signers credited.
