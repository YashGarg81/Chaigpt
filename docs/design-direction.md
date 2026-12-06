# Design Direction: Monsoon Workshop

Selected direction for the next ChaiGPT UI redesign phase.

## Intent

Monsoon Workshop gives ChaiGPT a focused technical identity: ink navy reading surfaces, rain blue context states, oxidized copper actions, and cloud backgrounds. It is atmospheric without becoming decorative, and is suited to chat, agents, research, coding, and dense workspace surfaces.

## Palette

- Canvas: cloud `#eef3f4` / dark ink `#141d25`
- Surface: `#f8fbfb` / dark `#1d2a34`
- Primary copper: `#b8784d` / dark `#d69a6f`
- Rain-blue context: `#dbeaf0` / dark `#274757`
- Navy text: `#18252d` / dark `#edf4f5`
- Chili danger: `#b6443d` / dark `#ef8c80`

## Typography

The foundation retains the existing Inter, Geist, and Geist Mono loading strategy to avoid a dependency or font-loading change. Inter handles UI and reading, Geist Mono handles code and technical metadata. A display face remains a later, separately approved decision.

## Surface rules

- Prefer semantic tokens over direct colors.
- Use warm borders and restrained elevation rather than glass effects.
- Keep reading surfaces calm; use copper only for action, focus, and progress.
- Preserve existing DOM hooks and behavior while components migrate.
