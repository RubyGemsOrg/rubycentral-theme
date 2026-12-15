# ADR 0003: Post image sizing

**Date:** 2026-12-15
**Status:** Accepted

## Context

The theme stretches images to fill their container. In a 930px post column,
the 688 × 768 badge photo in the RubyConf 2027 announcement grew to 930 × 1038,
putting the caption below the fold even when the photo began at the top of the screen.

## Decisions

Center standard Ghost image cards in posts and limit them to the column width
or 40rem, whichever is smaller. At the default font size, this leaves room for
the badge photo and its caption on a 900px-tall screen. Authors can still choose
wide or full-width cards. Galleries and pages keep their existing layout.

Use `width: revert-layer` in the same CSS layer as the global media rule so the
browser honors the width Ghost puts on each image. The existing responsive
image styles let larger photos shrink to fit the card.

## Alternatives Considered

With `width: auto`, browsers can derive an image's display width from `srcset`
and `sizes`. In the example post, the badge photo still filled the column.
A width cap alone would still stretch smaller images.
