# Monsoon Workshop Design System

Milestone 1 foundation. Components should consume semantic tokens from `app/globals.css` rather than introducing new literal colors or spacing values.

The active visual direction is Monsoon Workshop: ink navy, rain blue, oxidized copper, and cloud surfaces.

## Token groups

- Color roles: `background`, `foreground`, `card`, `popover`, `primary`, `secondary`, `muted`, `accent`, `destructive`, `border`, `input`, and `ring`.
- Layout rhythm: `--space-1` through `--space-12`.
- Motion: `--motion-fast`, `--motion-standard`, `--motion-slow`, and `--ease-standard`.
- Elevation: `--shadow-soft`.
- Radius: Tailwind theme radius tokens derived from `--radius`.

## Component rules

- Use the local primitives in `components/ui` before creating a feature-specific control.
- Every interactive control needs a visible focus state, disabled state, and an accessible name.
- Use `prefers-reduced-motion` safe transitions only on transform and opacity.
- Keep mobile targets at least 44px when the control is primarily touch-operated.
- Keep long AI output in a readable column and allow code/table overflow without viewport overflow.

## Themes

Light, dark, and system modes remain persisted by `ThemeProvider`. The root layout applies the selected mode before first paint. New components must use semantic variables so both themes work without component-level branching.

## Review checklist

- No new hard-coded color values in UI components.
- Keyboard navigation and focus-visible state verified.
- Loading, empty, error, disabled, and reduced-motion states considered.
- Responsive behavior checked at 360px, tablet, and desktop widths.
- Existing IDs, test selectors, API calls, and business behavior unchanged.
