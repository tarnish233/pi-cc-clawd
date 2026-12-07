# Clawd sprite packs

| Pack | Count | Source and terms |
| --- | ---: | --- |
| `official-sprites.json` | 25 | Clawd Quest in Claude macOS 6.6395.0. Unchanged. The official data is Anthropic's and is not under this extension's MIT license. |
| `community-sprites.json` | 90 | 88 [Clawd 400](https://github.com/khiqwq/clawd-400/blob/a06aef40b8e15a1049c6c94052c51922a5bdefa4/NOTICE.md) scenes by 风花叶 (CC BY 4.0) and the two original additions `Reading` and `Sign` by [Tespera](https://github.com/Tespera/clawd-crab/blob/3423161f4f9673bd89b68ef19be7fbcb59f395b0/tools/build-sprites.mjs) ([MIT notice](LICENSE-TESPERA.txt)). The project/author licences do not grant rights to the character itself. |
| `original-sprites.json` | 7 | Compact poses drawn for Pi: `Talking`, `Sleeping`, `Unpacking`, `TestTubes`, `TestPassed`, `TestFailed` and `PackingContext`. |

The runtime reads the three packs locally and decodes frame deltas lazily. No GIF or SVG decoder, browser, network fetch, or extra dependency is needed during playback.

## Community adaptations

- Clawd 400 by 风花叶 — [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) — <https://github.com/khiqwq/clawd-400>. Each clip links back to the exact gallery entry, which supplies its upstream ID and slug to the catalogue. The maintainer script recovers the original 40×40 pixel grid from the GIF, checks that 12× nearest-neighbor reconstruction is exact, then removes the union of transparent outer margins on a fixed canvas. Frame durations are unchanged.
- `Reading` retains its 24×18 canvas, 8 fps, and inclusive loop window from frame 3 to 34. Manual playback includes the book's entrance and exit. `Sign` combines the original 24×30 sprite with a fixed '?' placard using the original stick positions and keeps the separately timed outro.
- Third-party sticker and desktop extracts whose art is noncommercial, reserved, or not clearly licensed are not included. The attribution and character-rights boundary are also recorded in [NOTICE](../NOTICE).

Regenerate both non-official packs from the source checkout with Python and Pillow (Pillow 10 or newer), using pinned upstream revisions. Only the maintainer script needs these inputs and dependencies:

```sh
python3 scripts/build-sprite-packs.py --cache /tmp/pi-clawd-upstream
```

Each clip stores `w`, `h`, a palette, one row-major `base` and consecutive base-36 `deltas`. The transparent index is `.`. Timing is stored as `fps` or `durationsMs`; a subset of clips also has an inclusive `loop` range. Generated data should not be edited by hand.

## Official pack integrity

`official-sprites.json` is the embedded catalogue extracted read-only from Claude macOS 6.6395.0 (`clawdQuestEngine-lZ9dF-II.js`). It uses the original base palette indices and base-36 delta data. The source is the offline Clawd Quest engine, not the normal Claude prompt mascot's state machine.

- Source release date: 2026-11-17.
- SHA-256: `21fe0c314861b769f3532389ced58dde489449bf7630264254c91704fdeec4de`.
- Official release manifest: <https://downloads.claude.ai/releases/darwin/universal/RELEASES.json>.
