# Contributing to Bolt

Thanks for helping Bolt learn new tricks! 🤖

## Getting set up

```bash
npm install
npm start      # runs Bolt from source
npm test       # unit tests for the schedule logic
```

Only one Bolt can run at a time. Quit the running one (menu → **ออก**, "Quit") before starting another.

## Good first contributions

- Add sites to `focus.json` or browsers to its `browsers` list
- New nag lines for Focus Mode (`NAG` and `PRAISE` in `renderer/pet.js`)
- English translations of Bolt's lines and the menu
- New animations: add a sheet to `assets/`, list it in `sprites.json`, run `npm run prepare-sprites`
- Anything on the [roadmap](README.md#️-roadmap-help-wanted)

## Pull requests

1. Fork, then create a branch: `git checkout -b my-new-trick`
2. Keep the change focused: one feature or fix per PR.
3. Run `npm test` and try your change with `npm start`.
4. If Bolt looks different, add a GIF or screenshot to the PR. Reviewers love seeing him move.

## Ground rules for Focus Mode

Bolt is annoying on purpose, but he must stay **safe and respectful**:

- He never closes tabs, windows or programs, and never sends keystrokes to other apps.
- He never covers the browser's tab strip.
- He reads window titles only. No screenshots, no network, no logging of what you browse.

PRs that break these rules won't be merged.

## Bugs and ideas

Open an issue. For bugs, tell us your Windows version, your browser and what Bolt did.
