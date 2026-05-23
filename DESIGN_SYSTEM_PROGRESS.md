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

## STRICT RULE — zero shadcn / legacy tokens in an updated component

After a phase finishes retheming a component, that component **must contain zero shadcn-vocabulary class names**. This is non-negotiable for the four in-scope dialogs.

### Banned class fragments (search before declaring a phase done)

```
bg-background  bg-card  bg-popover  bg-muted  bg-accent  bg-secondary  bg-input
text-background  text-foreground  text-muted-foreground  text-card-foreground
text-popover-foreground  text-primary-foreground  text-secondary-foreground
text-accent-foreground
border-input  ring-ring
hover:bg-accent  hover:bg-secondary  hover:bg-muted  hover:text-foreground
```

As of Phase 8 the shadcn alias block is GONE — these names are no longer valid Tailwind utilities at all. If a class like `bg-card` reappears in a diff, Tailwind silently drops it and the element renders unstyled. The grep gate above is the only line of defence; run it before committing any retheme.

### Allowed DS-vocabulary replacements

| Use case | DS Tailwind utility |
|---|---|
| Page / canvas bg (dialog content surface in our pattern) | `bg-bg-page`, `bg-bg-canvas` |
| Card / elevated surface inside the dialog (asset tabs, exchange rows, slider indicator) | `bg-surface` |
| Muted / sunken surface (left-vs-right column tint, lock-overlay scrim, footer strip, neutral hover) | `bg-surface-sunken` (use `/30`–`/60` alpha for tints) |
| Primary text | `text-fg` (or shorthand `.fg`) |
| Subtle text | `text-fg-subtle` (or `.fg-subtle`) |
| Muted text (captions, hints, placeholders, secondary labels) | `text-fg-muted` (or `.fg-muted`) |
| Inverted text on dark fills (e.g. step-number badge text on `bg-fg`) | `text-fg-inverted` |
| Dark fill (e.g. step-number badge) | `bg-fg` |
| Brand fills | `bg-primary`, `text-primary` (or `.fg-primary`) |
| Brand soft / tint | `bg-primary/5`, `bg-primary-soft` |
| Destructive / success / warning text | `.fg-destructive`, `.fg-success`, `.fg-warning` |
| Price direction (auto-flippable via `[data-price-direction]`) | `.fg-price-up`, `.fg-price-down` |
| Border | `border-border`, `border-border-strong`, `border-border-stronger`, `border-primary` |
| Hover background (neutral) | `hover:bg-surface-sunken` (or `/40`–`/60` alpha). **This is the DS-canonical neutral hover colour** — same one used by `.ds-btn--ghost:hover`, `--quiet:hover`, `--icon:hover`, and `.ds-filter-chip:hover`. |
| Hover background (brand) | `hover:bg-primary-soft`, `hover:bg-primary-hover` |
| Typography | `.t-display`, `.t-title-1..5`, `.t-body-lg/md/sm`, `.t-label-lg/md/sm/xs`, `.t-overline[-sm/-xs]`, `.t-caption`, `.t-mono` |

### Pre-commit checklist for any retheming phase

1. Run `grep -nE "bg-background\|bg-card\|bg-popover\|bg-muted\|bg-accent\|bg-secondary\|text-background\|text-foreground\|text-muted-foreground\|text-card-foreground\|text-popover-foreground\|text-primary-foreground\|text-secondary-foreground\|text-accent-foreground\|border-input\|ring-ring\|hover:bg-accent\|hover:bg-secondary\|hover:bg-muted\|hover:text-foreground" <touched-file>` — must return **zero** matches.
2. Any colour, spacing, radius, shadow, or typography value that the DS does NOT provide a token for: **flag it in the work summary** (under a "Gaps in the DS" heading) so the owner can decide whether to extend the DS or accept the ad-hoc value. Do not silently introduce a hardcoded Tailwind utility or `[arbitrary-value]` for something the DS should own.
3. Static colour use → `.fg*` / `.bg-*` classes. When a `:hover` / `:focus` modifier is needed, the DS-mapped Tailwind utility (`hover:bg-surface-sunken`, `focus:border-primary`, etc.) is required because `.fg*` are not Tailwind utilities and don't compose with state modifiers.
4. **Foreground colour MUST be applied through `.fg-*` classes**, NOT through Tailwind's `text-{color}` form (e.g. `text-primary`, `text-dividends`, `text-fg-muted`). Reasons: (a) `text-{color}` overlaps Tailwind's typography vocabulary and reads as size/style at a glance — `text-dividends` is genuinely ambiguous; (b) typography utilities (the `.t-*` family) must stay colour-free, so foreground colour is always a separate, explicit class. Exception: state modifiers (`hover:text-fg`, `focus:text-primary`) — `.fg-*` cannot compose with modifiers, so the Tailwind form is the only option there.
5. **Typography utilities (`.t-*`) must NOT include colour.** Confirmed for `.t-display`, `.t-title-1..5`, `.t-body-*`, `.t-label-*`, `.t-overline*`, `.t-caption`, `.t-mono` — all colour-free. `.ds-section-label` is the deliberate exception (component-style utility for section headings — size + weight + uppercase + tracking + `fg-muted` colour bundled). Treat `.ds-section-label` as a component class, not as a typography class.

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
- [x] **Phase 5 — AddPositionDialog:** retheming-only pass (structure & UX unchanged; owner clarified the dialog was already designed in-house and the spec variant in the zip is **not** to be adopted). ✅
  - Hardcoded color literals removed: `text-red-600` → `.fg-destructive` (asterisks + search-error / no-match / unsupported-currency messages); `SlideTabSelector` active colors `text-green-600` / `text-red-600` → `fg-price-up` / `fg-price-down` (so the price-direction flip applies). 
  - Legacy primitive vocabulary: cancel & retry buttons swapped from `variant="outline"` to `variant="ghost"`; the redundant `className="bg-primary hover:bg-primary/90"` on the submit button was removed (default `variant="default"` already maps to `.ds-btn--primary`).
  - Typography swapped from ad-hoc Tailwind to DS utilities: field labels → `.t-label-sm`; column titles → `.t-title-5`; column subtitles, all `.text-[11px] .text-muted-foreground` hints/captions → `.t-caption .fg-muted`; status messages → `.t-body-sm`; exchange-row name → `.t-label-lg`; exchange-row currency badge & "show more" link → `.t-label-xs`; derived name → `.t-body-lg font-medium .fg`; lock-overlay title → `.t-label-lg`, sub → `.t-caption .fg-muted`; `DialogTitle` → `.t-title-2`; `DialogDescription` → `.t-body-sm`; asset-type pill text → `.t-label-lg`.
  - Step-badge "1"/"2" chips intentionally keep `text-[11px] font-bold` — micro-typography inside a 22 px chip, no closer DS scale entry.
  - Lock-overlay icon container `text-muted-foreground` → `.fg-muted` (static usage).
  - `.fg*` utility usage convention (confirmed in this pass): use `.fg`, `.fg-muted`, `.fg-destructive`, `.fg-primary`, `.fg-price-up/down` for **static** color. When a `:hover` / `:focus` modifier is needed, fall back to the Tailwind alias (`text-foreground`, `text-muted-foreground`) — the custom `.fg*` classes are not Tailwind utilities and don't compose with state modifiers.
- [x] **Phase 6 — TransactionFormDialog:** retheming-only pass (structure unchanged; spec variant in the zip not adopted, same reason as Phase 5). ✅
  - Hardcoded Tailwind colour literals removed: `text-{red,green,purple,gray}-{500,600}` and `bg-{red,green,purple,gray}-{600,700}` for type-coloured labels and per-type submit buttons → DS roles (`fg-price-up` / `fg-price-down` / `fg-dividends` / `fg-muted` for labels; new DS button variants for fills — see DS gap below). `text-red-500` asterisks → `fg-destructive`.
  - Read-only position label (when editing): `bg-muted/40 text-foreground` → `bg-surface-sunken/40 fg`.
  - "No positions available" empty state: `text-gray-500` → `fg-muted`; `text-sm` → `t-body-md`.
  - Currency hints (`text-xs font-normal text-muted-foreground`) → `t-caption fg-muted` (4 sites).
  - OTHERS-type hint: `text-xs text-gray-500` → `t-caption fg-muted`.
  - Cancel button: `variant="outline"` → `variant="ghost"` (DS vocab). Submit button: per-type `className=cn('flex-1', SUBMIT_COLORS[type])` chain → `variant={SUBMIT_VARIANT[type]}` with explicit DS variants. The dynamic `cn` import was removed (no longer used in this file).
  - **DS extension landed alongside:**
    - New semantic role `--color-dividends` (and `-soft`, `-fg`) in `globals.css` §2, aliasing `--color-accent`. Dark-mode inherits automatically because `--color-dividends: var(--color-accent)` resolves through whichever `--color-accent` is in scope.
    - New `.fg-dividends` text utility in §8 (`color: var(--color-dividends)`).
    - New filled button variants in §9: `.ds-btn--price-up`, `.ds-btn--price-down` (both flip automatically under `[data-price-direction="up-red"]` because they read `--color-price-up`/`down`), and `.ds-btn--dividends`. These bypass the Tailwind `bg-accent` alias (now neutral) and read the per-mode tokens directly.
    - New React variants in `button.tsx`: `variant="priceUp"`, `"priceDown"`, `"dividends"`. Three button-test cases pin the new variants.

  **Gaps in the DS uncovered this phase:**
  - No price-direction-aware filled button variants existed (DS had `success`/`destructive` semantic colour roles but no price-up / price-down filled buttons). Fixed in this phase. Important because BUY/SELL fills now correctly flip under `[data-price-direction="up-red"]` (CN/JP-style markets) — a hardcoded `bg-green-600` would have stayed green even after the flip.
  - No semantic `dividends` token. Fixed in this phase (`--color-dividends` aliases `--color-accent`). Call sites now read as intent (`fg-dividends`, `variant="dividends"`) rather than visual (`fg-accent`, `variant="accent"`).
  - No `neutral` filled button variant — for OTHERS, the original was `bg-gray-600` (neutral fill); we fell back to `primary` (DS blue) which slightly changes the action semantics. Acceptable for a small "OTHERS" CTA; consider adding `.ds-btn--neutral` if a future surface needs it.
  - `variant="ghost"` on the React Button API maps to DS `--quiet` (no border, no bg). For cancel buttons we got a borderless affordance that some users may want bordered. Did not block; will sweep API renaming in the existing post-Phase-7 TODO (`button.tsx` already documents this).
  - **No hover tokens for non-primary filled button roles.** `.ds-btn--primary:hover` reads `var(--color-primary-hover)` — a proper hover token. The filled variants `--destructive` (pre-existing), `--price-up`, `--price-down`, `--dividends` (Phase 6) all fall back to `filter: brightness(0.95)` because the DS does not ship `--color-*-hover` tokens for those roles. Works visually but is inconsistent with how `--primary` expresses hover, and bypasses the token system for those four variants. Cheap to extend if it ever becomes a problem (add `--color-destructive-hover`, `--color-price-up-hover`, etc., wire each `:hover` to its token); not blocking.
  - **No dialog-width sizing tokens.** Both AddPositionDialog (Phase 5) and TransactionFormDialog (Phase 6) use raw Tailwind size utilities for the modal max-width (`w-[min(60rem,95vw)]` and `max-w-md` respectively). The DS has `--control-h-{sm,md,lg,xl}` for control heights but no `--dialog-w-{sm,md,lg,xl}` family. Each new dialog re-derives an ad-hoc width. Consider adding a small token family when a third dialog has to make the same call.
- [x] **Phase 7 — PositionDetailDialog:** retheming-only pass + small structural cleanup (no UX redesign). ✅
  - **Width regression analysis (owner-reported):** the dialog already passes `sm:max-w-[960px]` as a Tailwind utility on `<DialogContent>`. With Phase 5's `@layer components` wrap, that utility correctly beats the wrapper's 32rem default at ≥640px viewports. So the regression should have self-resolved when Phase 5 landed; no extra width fix was needed in Phase 7. If it ever resurfaces, the surgical fix is to switch this dialog to a raw `DialogPrimitive.Content` (matching AddPositionDialog) — bypasses the wrapper's defaults entirely.
  - **Strict-rule grep returns zero hits** on `PositionDetailDialog.tsx` after retheme. Lint 0 errors, 52/52 tests pass.
  - **Layout convention applied:** dialog content gets `bg-bg-page` (page-grey base), matching Phase 5/6. Removed three redundant `bg-background` overrides (header, footer) and two `bg-[#fcfcfd]` hardcodes (transactions column + sticky transaction-header strip) — all now inherit the dialog's `bg-bg-page`. StatCards inside stay `bg-surface` (white cards on the grey body), giving the data the visual hierarchy.
  - **StatCard refactor:** highlight union retyped from `'green' | 'red' | 'purple'` (visual) → `'priceUp' | 'priceDown' | 'dividends'` (semantic DS roles). Soft-fill backgrounds now read `bg-price-up-soft` / `bg-price-down-soft` / `bg-dividends-soft` / `bg-surface` (default). Label colours use `.fg-price-up` / `.fg-price-down` / `.fg-dividends` / `.fg-muted`. The `editable` hover state's `has-[:focus-within]:!bg-white` switched to `!bg-surface`.
  - **TxRow icon-bg + bar colours** swept from `bg-green-50 text-green-700` / `bg-red-50 text-red-700` / `bg-purple-50 text-purple-700` / `bg-gray-100 text-gray-600` → DS soft/text utilities. Bars from `bg-{green,red,purple,gray}-{500,400}` → `bg-price-up` / `bg-price-down` / `bg-dividends` / `bg-fg-muted`. Row hover from `bg-black/[0.02]` → `bg-surface-sunken/40`. Action buttons (edit/delete) hover from `bg-black/[0.06]` → `bg-surface-sunken`.
  - **Per-element typography + colour swap** (~30 sites): `text-muted-foreground` → `text-fg-muted`; `text-foreground` → `text-fg`; per-pnl conditional `'text-green-600' / 'text-red-600'` → `'fg-price-up' / 'fg-price-down'`; dividend total `"text-purple-700"` → `"fg-dividends"`; currency badge `bg-black/5` → `bg-surface-sunken`.
  - **SECTION_LABEL hoist:** the file-level `const SECTION_LABEL = 'text-[11px] font-semibold uppercase tracking-wider text-muted-foreground'` constant was replaced with the existing `.ds-section-label` class (already in §9 of `globals.css`, exact same spec). Five call sites updated.
  - **Cancel/Discard/Close buttons:** `variant="outline"` → `variant="ghost"` (matches Phase 5/6 convention; the API rename to a DS-canonical "bordered ghost" stays in the post-Phase-7 button.tsx TODO).
  - **DS extension landed alongside:**
    - Re-added `--color-dividends-soft: var(--color-accent-soft)` in `globals.css` §2 (light) and §3 (dark). It was deleted in Phase 6 per YAGNI; Phase 7 proved the YAGNI wrong (StatCard highlight + TxRow icon backgrounds need the soft purple fill). Adding it back so the dividends colour family is complete (`--color-dividends`, `-soft`, `-fg`).
    - Exposed the full dividends family in `@theme inline` §5 so Tailwind utilities `bg-dividends`, `bg-dividends-soft`, `text-dividends`, `text-dividends-fg` are generated.

  **Gaps in the DS uncovered this phase:**
  - **No display-scale typography utilities for "hero" prices.** The total-P&L value in the header uses `text-[28px] font-bold leading-none tabular-nums tracking-tight` — no DS utility matches. `.t-display` is 24px. The ticker H2 uses `text-[26px] font-bold tracking-tight leading-none`. Both kept as arbitrary Tailwind values (intentional micro-scale tuning), but a `.t-display-xl` / `.t-display-2xl` would cover them cleanly when more "hero numbers" appear.
  - **No `text-[12.5px]` / `text-[13.5px]` / `text-[15px]` matches in the type scale at regular weight.** The DS scale has `.t-label-md` (12.5px, weight 600), `.t-title-5` (13.5px, weight 700), `.t-title-4` (15px, weight 700) — but they all bake font-weight into the utility. Sites in this dialog need 12.5px regular (TxRow qty × price) or 13.5px regular (TxRow total amount) where the weight is locally applied. Kept as arbitrary Tailwind. A weight-free `.t-size-12_5` / `.t-size-13_5` would close this gap.
  - **Naming-clarity rule formalised (no DS gap, just a convention):** owner clarified during Phase 7 review that foreground colour must always go through `.fg-*` and never through the Tailwind `text-{color}` form (e.g. `text-dividends`). The latter is genuinely ambiguous — `text-dividends` looks like it could be a font-style. The strict rule + cheatsheet were updated to document this; all `text-{DS-color}` usages in `PositionDetailDialog.tsx` (~12 sites including the StatCard / TxRow colour pairs) were swept to `.fg-*`. State modifiers (`hover:text-fg`, `focus:text-primary`) remain on the Tailwind form because `.fg-*` cannot compose with them.

- [x] **Phase 8 — Single-source-of-truth sweep (Layer B primitives + alias deletion):** retire the parallel shadcn vocabulary so the codebase has exactly one design system. ✅
  - 22 unused primitives deleted; 16 call-site files and 21 surviving primitives DS-swept; alias block (22 tokens) + the `--color-accent`/`--color-secondary` Tailwind exposures deleted; folder renamed `src/components/ui/` → `src/components/ds-primitives/`. All acceptance grepd green; 186/186 tests pass; build green.
  - Side effect of the cleanup: `bg-accent`, `bg-secondary` and their `*-soft`/`*-fg` variants are no longer Tailwind utilities. The DS-internal CSS rules (`.ds-pill--asset`, etc.) still consume `--color-accent` / `--color-secondary` via raw `var()` reads — those tokens live at `:root` and continue to drive the pill colours. For app-level "accent purple" intent, the semantic alias `--color-dividends` (with its `bg-dividends`/`fg-dividends` utilities) is the only path.

  **Original phase plan (kept for reference):**

  **Motivation.** Phases 4–7 left the codebase in a clean-call-site / dirty-primitive state. The four target dialogs were 100% DS at Layer A, but the `src/components/ui/` primitives they consume still ship shadcn class names (`bg-input-background`, `border-input`, `bg-popover`, `text-muted-foreground`, `bg-accent`, `z-50`, `ring-ring`, `dark:bg-input/30`, …). Those names are resolved through a 22-token alias block in `globals.css` (currently lines 539–569). Every Layer-B bug surfaced during user testing (white-on-white field borders, dropdown buried behind dialog, disabled `opacity:50` for readonly fields, etc.) traced back to that alias layer. Owner directive: "I absolutely don't want 2 sets of design system in my codebase. There should only be 1 `bg-surface`, 1 `text-primary`, etc."

  **Approach (B from the A/B audit):** delete what isn't used, DS-ify what is, delete the alias block, rename the folder. No parallel `src/components/design-system/` folder — single source of truth.

  **Step 1 — Delete unused primitives (24 files).** Confirmed zero external importers via `grep -rl "from .*/ui/<name>'" src` for each:

  ```
  accordion · alert · aspect-ratio · avatar · breadcrumb · carousel · chart ·
  collapsible · context-menu · drawer · dropdown-menu · form · hover-card ·
  input-otp · menubar · navigation-menu · progress · resizable · sidebar ·
  slider · sonner · toggle-group
  ```

  If any of these primitives are needed later, regenerate via the shadcn-ui CLI and DS-ify before merging — they are not lost, just one command away.

  **Step 2 — DS-ify the surviving primitives (32 files).** For every file under `src/components/ui/`, every banned class fragment (see strict-rule list above) and every `dark:*` shadcn override is replaced with an explicit DS token. Key swaps:

  | shadcn alias | DS replacement |
  |---|---|
  | `bg-background` | `bg-bg-page` |
  | `bg-card`, `bg-popover` | `bg-surface` |
  | `bg-muted` | `bg-surface-sunken` |
  | `bg-accent` (neutral hover) | `bg-surface-sunken` |
  | `bg-input-background` | `bg-surface` |
  | `text-foreground`, `text-card-foreground`, `text-popover-foreground` | `fg` |
  | `text-muted-foreground` | `fg-muted` |
  | `text-primary-foreground` | `text-primary-fg` |
  | `border-input` | `border-border-strong` |
  | `ring-ring`, `focus-visible:ring-ring` | `ring-primary`, `focus-visible:ring-primary` |
  | `dark:bg-input/30`, `dark:hover:bg-input/50` etc. | dropped (DS tokens already handle theme via `[data-theme="dark"]`) |

  **Step 3 — Delete the alias block.** Once Step 2 grep passes (see acceptance criterion), delete `globals.css:539–569` (the 22 shadcn aliases) and any sibling that no remaining primitive references. From this point forward, `bg-card` / `border-input` / `text-muted-foreground` / etc. are *not Tailwind classes*; any future regression is a build-time absence rather than a runtime visual bug.

  **Step 4 — Rename `src/components/ui/` → `src/components/ds-primitives/`.** Mechanical sweep of every import path across `src/`. Bundled into one commit at the end of the phase so the import-churn diff is self-contained.

  **Acceptance criteria (un-fudgeable, runnable before commit):**

  1. `grep -rnE "bg-background|bg-card|bg-popover|bg-muted|bg-accent|bg-secondary|bg-input-background|text-background|text-foreground|text-muted-foreground|text-card-foreground|text-popover-foreground|text-primary-foreground|text-secondary-foreground|text-accent-foreground|border-input|ring-ring|bg-input|hover:bg-accent|hover:bg-secondary|hover:bg-muted|hover:text-foreground|dark:bg-input|dark:hover:bg-input" src/` returns **zero** hits.
  2. The shadcn alias block in `globals.css` is gone — `grep -nE "color-(background|card|popover|muted|accent|secondary|input|input-background|ring|sidebar)" src/styles/globals.css` returns only the DS-canonical names (`--color-primary`, `--color-surface`, etc.), not the shadcn aliases.
  3. `src/components/ui/` no longer exists; every import resolves to `src/components/ds-primitives/`.
  4. `npm run lint && npm run typecheck && npm run build && npm test` all pass.
  5. The four target dialogs (Phases 4–7) render visually identical to pre-Phase-8 (spot-check; the changes are *pure renames* of identically-resolving classes, so any visual diff is a regression).

  **Risks acknowledged:**
  - `--color-input` deletion is silent-regression-prone: if any `border-input` is left over, Tailwind drops the class and the field renders with browser-default `currentColor` border (looks fine in light mode, breaks in dark). Acceptance grep #1 catches this.
  - `--color-ring` deletion affects keyboard-only focus rings (accessibility). The replacement (`ring-primary`) is the same colour, but every site must rename — acceptance grep #1 catches this too.
  - Folder rename touches ~250 import lines. Done last so it's a self-contained mechanical diff with no semantic changes.

## Resuming-session checklist (for future Claude)

1. Read this file.
2. Read `DesignSystem.html` top to bottom plus the spec HTML for the phase you're on.
3. Check `TaskList` for outstanding tasks.
4. Verify the foundation is intact: `src/styles/globals.css` should reference `--color-primary`, `--color-fg`, etc.; `index.html` should not contain Google Fonts link; `ThemeProvider` should use `attribute="data-theme"`.
5. Run `cd r_trading_journal_web && npm run lint && npm run build` before committing any phase.

## Notes / gotchas

- **Dialog z-index trap:** the DS scrim sits at `--z-overlay: 500` while the content uses `--z-modal: 1000`. Any dialog that bypasses the `DialogContent` wrapper and renders raw `DialogPrimitive.Content` (e.g. AddPositionDialog, TransactionFormDialog, PositionDetailDialog — they need custom mobile/desktop positioning) MUST set `z-[1000]` on the content, not the Tailwind default `z-50`. With `z-50` the content renders behind the scrim and every click dismisses the dialog. Phase 5 fix landed in `AddPositionDialog`; check the same pattern in Phases 6 & 7.
- The bundle uses `--font-mono: var(--font-ui)` inside `tokens.css` (one family, tabular-nums utility). But `styles.css` references `'JetBrains Mono'`. Owner intent (per HTML mockups) is JetBrains Mono for ticker/price/qty. We honor the HTML mockups: `--font-mono` points at JetBrains Mono.
- Tag chip uses inline `--tag-hue` CSS variable per chip; hue derives from the tag's stored color via a small hash helper.
- Price-direction flip (`[data-price-direction="up-red"]`) is included but no UI control yet — out of scope for this rollout.
