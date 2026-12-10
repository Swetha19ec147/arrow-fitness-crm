# Design direction: black and yellow, gym floor

## What I studied
Searches for gym-management dashboards returned vendor comparison pages (Glofox, Mindbody, Gymdesk, PushPress, Wodify), not screenshots, so I could not study their screens directly. I then pulled real production sites from a design archive that fit "powerful, athletic, black, high contrast". These are style references, not gym CRMs.

| Reference | What to take | What to leave |
|---|---|---|
| Fitbod (fitbod.me) | Charcoal ground, one hot accent, big plain numbers (15M+, 120M+) | Pink accent |
| Lamborghini | Heavy condensed capitals, yellow action buttons on black, power through restraint | Photography-led layout |
| Beard Meats Food | Chunky white type on charcoal, neon accent used sparingly | Sticker doodles |
| Redis | Tight condensed headline, dense but ordered card list | Teal and red |
| Ploy | Huge condensed headline, nothing else competing with it | Photo balloons |
| Raycast | Calm dark ground, product UI shown at true size | Red streaks |

Common pattern across all six: one dark ground, one accent, big condensed type, almost no decoration. That is also what a gym whiteboard looks like.

## Rules for the Arrow Fitness app
- Ground `#0A0A09`, panels `#141412`, text warm white `#F3EEE3`.
- One accent: **yellow `#FFD60A`**, with black text on it. Used for the main button, the active menu bar, focus rings and the one number that matters on a screen.
- Red `#C8102E` only means a problem: expired, overdue, failed, delete.
- Big numbers set in Big Shoulders (condensed), body text in Public Sans.
- Flat and square (2 px corners). No gradients, no glass, no shadows on cards.
- Reception and trainer screens use the same system, with larger tap targets on the front desk.

## Status
App, home and login are all black and yellow now (`arrow.css`, `Landing.module.css`, `auth.module.css`). Checked in a browser: home page and the app's Home screen. The login page and the inner screens (calendar, member page, offers, reports) are not yet checked by eye.
