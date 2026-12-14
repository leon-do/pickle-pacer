# Pickle Pacer

Create a website

- vanilla js
- background pastel green
- tapping the screen will increment by one
- after tapping, a pickle.png float to the bottom of the screen
- shaking the screen will reset the pickles
- if i tilt my screen, make the  pickles move like it's in a jar
- save the current value to localstorage
- on load, drop the pickles saved in local storage
- pickles drop slowly
- pickles are big and proportional to screen size
- clicking a pickle will remove it (and decrement the count)
- no cap on pickles: if they fill the screen, shrink them so they all fit
- swipe down to refresh the page
- show "tap to add a pickle", "tap pickle to remove" and "shake to reset to 0" under the counter; hide them on the first tap (they come back after a shake reset)
- on desktop (mouse/trackpad), the reset hint reads "press R to reset to 0" and only a capital R (Shift+R or Caps Lock) resets the jar; lowercase r does nothing

## Files

- `index.html` – page shell (canvas, counter, hint)
- `style.css` – pastel green background, counter/hint styling
- `app.js` – everything else: tapping, physics, tilt, shake, localStorage
- `pickle.png` – 1000x800 transparent PNG; the pickle art is cropped to its bounding box (`SRC` in `app.js`)

## How it works

- **Counter = pickles in the jar.** Taps add one, popping a pickle subtracts one, shake resets to 0. Saved under localStorage key `pickle-jar-count`; on load the jar refills with that many pickles.
- **Physics** is position-based (integrate → push overlapping circles apart → derive velocity from movement). This keeps piles from jittering; don't go back to impulse-only collisions. Pickles are circles (radius = `size * 0.42`) with a uniform-grid broad phase.
- **Tilt** uses `deviceorientation` beta/gamma converted to a gravity vector, rotated for landscape via `screen.orientation.angle`. **Shake** uses `devicemotion`: 6 jolts over ~2g within 1.5s, each ≥100ms apart and reversing direction, so dropping or setting down the phone doesn't reset it (`SHAKE_*` constants). iOS needs `requestPermission()` on the first tap, and both only work over HTTPS or localhost.
- **Sizing:** `PICKLE_SCALE` × the screen's short side, shrunk smoothly once pickles would cover more than `JAR_FILL` of the screen.
- **Gestures:** taps fire on `pointerup` only if the finger moved < `TAP_SLOP`; a downward swipe ≥ `PULL_REFRESH` calls `location.reload()` (custom, since native pull-to-refresh is blocked by `touch-action: none`).
- New pickles can't be popped for `POP_GRACE_MS` so rapid tapping doesn't undo itself.

## Tuning (top of `app.js`)

`GRAVITY` (fall speed), `AIR_DAMPING`, `PICKLE_SCALE`, `JAR_FILL`, `RESTITUTION`, `SUBSTEPS` / `SOLVER_ITERS`.

## Running

`python3 -m http.server` → http://localhost:8000. To test tilt/shake on a phone, serve it over HTTPS (e.g. a tunnel or static host).
