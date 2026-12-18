# ADR 0002: Post author attribution

**Date:** 2026-12-15

**Status:** Proposed

## Context

Ghost requires an author on each post. The 2022 import credited 113 posts to the account that ran it. Turning on bylines with those assignments would give that person credit for unsigned announcements and omit people who signed their work.

## Decisions

Use signatures in the published text to assign authors in Ghost. Credit the closing signers first, then the people who signed an opening note or a contributor section. Give unsigned posts to `ruby-together` before 2022 and `ruby-central` from 2022 onward. Editors can review the evidence and change an assignment through Ghost Admin. [Mapping and rollout](../../import-posts/author-attribution/README.md)

Render named authors under the title in the standard post template, in Ghost's author order. Omit each organisation account, including when it appears alongside a person. Pages keep their existing headers. Author names are plain text because the site's routes disable author archives. [Routes](../../import/routes.yaml)

## Alternatives considered

Leaving every byline hidden would also hide the people whose authorship is documented. Keeping overrides in the theme would give editors two places to maintain author assignments and leave Ghost's own records incorrect.
