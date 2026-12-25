<p align="center">
  <img src="resources/logo.png" alt="Moses Says Logo" />
</p>

# Moses Says

A modern musical memory sequence game built with HTML, CSS, JavaScript, and the Web Audio API. Zero build steps and zero
external dependencies — open `index.html` directly in any browser or host it on GitHub Pages.

## Features

- **Three Difficulty Modes:**
    - **Easy** — `2×2` grid (`4` pads in total)
    - **Medium** — Circular pizza wheel (`6` slices in total)
    - **Hard** — `3×3` grid (`9` pads in total)
- **Fixed Pastel Palette:** 9 maximally distinct pastel colors applied consistently in order across all difficulties.
- **Speed & Score Multiplier (`1×` / `2×` / `3×`):** Play faster to earn `1×`, `2×`, or `3×` points per cleared round.
  Points are locked at the end of the sequence playback so switching speed mid-turn cannot inflate scores.
- **Unified Volume Slider:** Adjust audio from `0–100%`; dragging to `0` switches cleanly to the mute icon.
- **Sequence Replay:** Watch the full missed pattern again from the Game Over screen.
- **Persistent State:** Saves volume, difficulty, speed, and per-difficulty high scores in `localStorage`.
- **Keyboard & Touch Support:** Play smoothly on desktop or mobile.

## Controls

| Action             | Control                                      |
|--------------------|----------------------------------------------|
| Press Pad          | Click / Tap, or keys `1`–`9`                 |
| Start / Play Again | `Play` button, `Space`, or `Enter`           |
| Mute / Unmute      | Speaker icon, slider to `0`, or `M`          |
| Restart Game       | Restart button (enabled once playing) or `R` |
