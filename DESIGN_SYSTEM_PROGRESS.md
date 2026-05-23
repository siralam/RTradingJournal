# Design System Rollout — Progress Tracker

Source of truth for the multi-session design-system migration. Update this file in every commit that advances the rollout.

## Source bundle

`/tmp/design_system/rportfolio/project/` (extracted from `~/Downloads/rTradingJournal_designSystem2.zip`). Key files:
- `tokens.css` — primitive palette, semantic light/dark tokens, type scale, spacing, radius, motion, shadows, utility classes.
- `styles.css` — page-level styles (mostly out of scope; cherry-pick patterns).
- `DesignSystem.html` — the canonical design-system spec (always re-read first when resuming).
- `CreatePositionDialog.html` — spec for Add Position Dialog.
- `AddTransactionDialog.html` — spec for Transaction Form Dialog (add + edit).
- `PositionDetailDialog.html` — spec for Position Detail Dialog.
- `TagSelector.html` — spec for the TagSelector component.
- `create-position.css`, `create-position.js`, `add-transaction.js` — interaction/styling helpers.

## Decisions taken (DO NOT re-litigate without owner)

1. **Token coexistence:** REPLACE existing tokens. Other pages may visually shift — owner explicitly OK'd because they'll be redesigned later.
2. **Dark mode:** switch from class-based (`.dark`) to attribute-based (`[data-theme="dark"]`) via `next-themes` `attribute="data-theme"`. This matches the design system file as-shipped — no token-rename hack needed.
3. **Fonts:** self-host Inter + JetBrains Mono via `@fontsource/inter` and `@fontsource/jetbrains-mono` npm packages. Imported once in `main.tsx`.
4. **Primitives scope:** The 4 target dialogs must be 100% on the new design system. Shadcn primitives they consume (Dialog, Button, Input, Label, Select, Popover, Tabs, Checkbox, DecimalInput, etc.) get re-themed in place. Bespoke pieces (Pill, SectionLabel, TagChip, FilterChip) live under `src/components/ds/`.

## Target components (in-scope dialogs)

| # | Component file | HTML spec |
|---|---|---|
| 1 | `src/components/positions/AddPositionDialog.tsx` | `CreatePositionDialog.html` |
| 2 | `src/components/transactions/TransactionFormDialog.tsx` | `AddTransactionDialog.html` |
| 3 | `src/components/positions/PositionDetailDialog.tsx` | `PositionDetailDialog.html` |
| 4 | `src/components/TagSelector.tsx` | `TagSelector.html` |

Everything else is intentionally out of scope.

## Phases (commit boundaries)

Each phase ends in a single commit. Pause for owner review **before** every commit.

- [x] **Phase 1 — Foundation:** install fonts, replace `globals.css` with new tokens + type/color utility classes. Verify build runs. ✅
  - `@fontsource/inter` + `@fontsource/jetbrains-mono` installed; weights 400/500/600/700 imported in `main.tsx`.
  - `globals.css` rewritten: primitive palette → semantic tokens (light + `[data-theme="dark"]`) → Tailwind `@theme inline` map. Includes legacy shadcn aliases (`--color-background`, `--color-card`, etc.) so existing primitives still resolve.
  - `next-themes` ThemeProvider was never actually mounted in the app — only Sonner reads `useTheme()` (defaults to `'system'`). No code change needed there; dark token block is keyed `[data-theme="dark"]`.
- [x] **Phase 2 — Shared primitives:** added `src/components/ds/`. ✅
  - Component CSS appended to `globals.css` section 9: `.ds-pill[--variant]`, `.ds-tag[--solid]`, `.ds-section-label`, `.ds-card[--raised|--dialog|--flush]`, `.ds-banner[--success|--warning|--destructive]`, `.ds-filter-chip`.
  - React wrappers: `Pill`, `TagChip`, `SectionLabel`, `Card`, `Banner`, `FilterChip` + `tag-hue.ts` (hex/rgb → OKLCH hue, with hash fallback by label).
  - Barrel: `src/components/ds/index.ts`.
  - Consumers import from `@/components/ds` (the `@/*` path alias is configured in tsconfig and works in Vite).
- [x] **Phase 3 — DS is the only source of truth for tokens:** ✅
  - `bg-accent` resolves to **DS purple** and `bg-secondary` resolves to **DS indigo** everywhere — inside our existing primitives in `src/components/ui/` too. The DS speaks through every component.
  - Generic Tailwind names that don't conflict (`background`, `foreground`, `card`, `popover`, `muted`, `ring`, `input*`, `sidebar-*`, `*-foreground`) are aliased to DS tokens so legacy class references render correctly. These aliases are temporary scaffolding — when the last consumer of an alias is gone, delete the alias.
  - **Vocabulary note:** "shadcn" describes the *origin* of files in `src/components/ui/`, not a category we maintain. Every file there is ours; either modify it to fit the DS (option B) or replace it with a `ds/` primitive (option A) when a target dialog needs the change.
  - **Leaf primitives rewritten in place** (still under `src/components/ui/`, since they're heavily imported and rewriting in place avoids cross-file churn): `button.tsx`, `input.tsx`, `textarea.tsx`, `label.tsx`, `dialog.tsx`. Each now applies a single `.ds-*` class from `globals.css` section 9 and lets the DS token / spec drive height, padding, radius, type, focus ring, colors. Button keeps the legacy variant API surface (`default | destructive | outline | secondary | ghost | link` × `default | sm | lg | icon`) but each value maps to the closest DS variant (`primary | destructive | ghost | quiet` × `default | sm | icon`) so existing call sites keep compiling.
  - `decimal-input.tsx` wraps `Input` and inherits the new visual — no edit needed.
  - **Composite primitives** (`date-time-picker`, `dialog-time-picker`, `time-picker`, `slide-tab-selector`, `currency-select`, `crypto-coin-search`, `type-badge`) **stay deferred into Phases 4–7** because their structural shape depends on the dialog context that consumes them (form rows, segmented controls inside transaction-type pickers, etc.). Each composite is rewritten alongside the dialog that needs it.
- [x] **Phase 4 — TagSelector:** rewrite per `TagSelector.html` + DS canonical chip from `DesignSystem.html`. ✅
  - `src/components/TagSelector.tsx` now consumes `ds/TagChip` (variant `solid` for selected row, `soft` for unselected popover grid; `leading` prop for the Check icon on selected grid chips), `ds/SectionLabel` for "New tag" header, `Button` (variants `primary` / `quiet` size `sm`) for the create-form actions, and `Input` for both the search box and the new-tag name field.
  - Three small CSS classes added to `globals.css`: `.ds-tag-add` (dashed `+ Tag` button), `.ds-tag-more` (`+N more` button), `.ds-tag-popover` (320 px floating panel, shadow-pop, radius-xl).
  - Two new modifiers on `.ds-input`: `--sm` (32 px) and `--leading` (left-padded 30 px for an overlaid search icon). These are reused by AddPositionDialog / PositionDetailDialog popovers in later phases.
  - Color swatches use new `.ds-swatch` + `.ds-swatch--custom` classes; user color passed via inline `--_swatch-color` custom property.
  - `TagChip` gained a `leading?: ReactNode` prop that overrides the default dot.
  - i18n: added `tags.moreCount` (`+{{count}} more`) and `tags.manageTags` (aria-label) in both `en` and `zh-TW`.
  - Behaviour preserved: outside-click + Esc close, Enter toggles exact match or opens create form, delete confirmation suppresses outside-click via `dialogActiveRef`, custom color via overlaid `<input type="color">`.
- [ ] **Phase 5 — AddPositionDialog:** rewrite per `CreatePositionDialog.html`.
- [ ] **Phase 6 — TransactionFormDialog:** rewrite per `AddTransactionDialog.html`.
- [ ] **Phase 7 — PositionDetailDialog:** rewrite per `PositionDetailDialog.html`.

## Resuming-session checklist (for future Claude)

1. Read this file.
2. Read `DesignSystem.html` top to bottom plus the spec HTML for the phase you're on.
3. Check `TaskList` for outstanding tasks.
4. Verify the foundation is intact: `src/styles/globals.css` should reference `--color-primary`, `--color-fg`, etc.; `index.html` should not contain Google Fonts link; `ThemeProvider` should use `attribute="data-theme"`.
5. Run `cd r_trading_journal_web && npm run lint && npm run build` before committing any phase.

## Notes / gotchas

- The bundle uses `--font-mono: var(--font-ui)` inside `tokens.css` (one family, tabular-nums utility). But `styles.css` references `'JetBrains Mono'`. Owner intent (per HTML mockups) is JetBrains Mono for ticker/price/qty. We honor the HTML mockups: `--font-mono` points at JetBrains Mono.
- Tag chip uses inline `--tag-hue` CSS variable per chip; hue derives from the tag's stored color via a small hash helper.
- Price-direction flip (`[data-price-direction="up-red"]`) is included but no UI control yet — out of scope for this rollout.
