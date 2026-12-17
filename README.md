# The Arcade

Games for [thatonedrawer.com/games](https://thatonedrawer.com/games/).

- `crumb-patrol/`: Crumb Patrol, a tower defense roguelike. Single HTML file, no build step.

Pages load the shared top bar from `/nav.js` on the main site.

## Cloud saves

`cloud.js` adds a "Sign in to save" button to a game and copies its saves to your That One Drawer account (the same Supabase project and sign-in as the Recipe Box). Turn it on in a game with:

```html
<script src="/games/cloud.js" data-game="my-game" data-prefix="mygame-" defer></script>
```

Every `localStorage` key starting with `data-prefix` is uploaded a few seconds after it changes and restored when you sign in on another browser. One-time setup: run `game-saves-setup.sql` in Supabase (SQL Editor > New query > Run).
