(() => {
    "use strict";

    const STORAGE_KEY_SETTINGS = "moses-says:settings:v1";
    const STORAGE_KEY_BEST_PREFIX = "moses-says:best:";

// Difficulty presets mapping directly to pad counts.
    const DIFFICULTIES = {
        easy: {label: "Easy", padCount: 4},
        medium: {label: "Medium", padCount: 6},
        hard: {label: "Hard", padCount: 9},
    };

// Valid speed & score multipliers.
    const SPEED_LEVELS = [1, 2, 3];

// Base timings match MosesSaysGui.java; divided by the active speed multiplier (1x / 2x / 3x).
    const BASE_TIMING = {
        baseTone: 460,
        minTone: 220,
        stepDrop: 20,
        gap: 140,
        goodWait: 700,
        startWait: 550,
    };

// 9 maximally distinct pastel colors, always applied in this exact order (1..9).
// Easy uses 1-4, Medium uses 1-6, Hard uses 1-9.
    const DEFAULT_PALETTE = [
        "#F79AA0", // 1: Pastel Watermelon Red
        "#8CC4F8", // 2: Pastel Sky Blue
        "#8EE5B0", // 3: Pastel Mint Green
        "#F9E485", // 4: Pastel Butter Yellow
        "#C3A6F7", // 5: Pastel Lavender
        "#F8B986", // 6: Pastel Apricot Orange
        "#7EE4E8", // 7: Pastel Aqua Cyan
        "#F6A8DC", // 8: Pastel Bubblegum Pink
        "#C5E88A", // 9: Pastel Soft Lime
    ];

    const DEFAULT_SETTINGS = {
        difficulty: "easy",
        speed: 1,
        volume: 70,
    };

    const MAX_VISIBLE_DOTS = 16;

// --- Color helpers ---

    function hexToRgb(hex) {
        const clean = hex.replace("#", "");
        const num = parseInt(clean, 16);
        return {
            r: (num >> 16) & 255,
            g: (num >> 8) & 255,
            b: num & 255,
        };
    }

    function rgbToHex(r, g, b) {
        const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
        return (
            "#" +
            [clamp(r), clamp(g), clamp(b)]
                .map((v) => v.toString(16).padStart(2, "0"))
                .join("")
        );
    }

    function shadeHex(hex, factor) {
        const {r, g, b} = hexToRgb(hex);
        if (factor >= 0) {
            return rgbToHex(r + (255 - r) * factor, g + (255 - g) * factor, b + (255 - b) * factor);
        }
        const mul = 1 + factor;
        return rgbToHex(r * mul, g * mul, b * mul);
    }

    function getContrastColor(hex) {
        const {r, g, b} = hexToRgb(hex);
        const y = 299 * r + 587 * g + 114 * b;
        return y >= 158000 ? "#1e293b" : "#ffffff";
    }

// --- Storage helpers ---

    function loadSettings() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY_SETTINGS);
            if (!raw) return {...DEFAULT_SETTINGS};
            const parsed = JSON.parse(raw);
            const difficulty = Object.prototype.hasOwnProperty.call(DIFFICULTIES, parsed.difficulty)
                ? parsed.difficulty
                : DEFAULT_SETTINGS.difficulty;
            const speed = SPEED_LEVELS.includes(parsed.speed)
                ? parsed.speed
                : parsed.fastMode === true
                    ? 2
                    : DEFAULT_SETTINGS.speed;
            const volume =
                typeof parsed.volume === "number" && Number.isFinite(parsed.volume)
                    ? Math.max(0, Math.min(100, Math.round(parsed.volume)))
                    : parsed.muted === true
                        ? 0
                        : DEFAULT_SETTINGS.volume;
            return {difficulty, speed, volume};
        } catch {
            return {...DEFAULT_SETTINGS};
        }
    }

    function saveSettings(settings) {
        try {
            localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(settings));
        } catch {
            // Ignore storage quota / privacy mode errors.
        }
    }

    function loadBestScore(modeKey) {
        try {
            const raw = localStorage.getItem(`${STORAGE_KEY_BEST_PREFIX}${modeKey}`);
            const val = parseInt(raw || "0", 10);
            return Number.isFinite(val) && val > 0 ? val : 0;
        } catch {
            return 0;
        }
    }

    function saveBestScore(modeKey, score) {
        try {
            localStorage.setItem(`${STORAGE_KEY_BEST_PREFIX}${modeKey}`, String(score));
        } catch {
            // Ignore storage quota / privacy mode errors.
        }
    }

// --- Game Controller ---

    const dom = {
        stage: document.getElementById("stage"),
        padGrid: document.getElementById("padGrid"),
        roundValue: document.getElementById("roundValue"),
        scoreValue: document.getElementById("scoreValue"),
        bestValue: document.getElementById("bestValue"),
        modeBadge: document.getElementById("modeBadge"),
        statusPill: document.getElementById("statusPill"),
        statusText: document.getElementById("statusText"),
        progressTrack: document.getElementById("progressTrack"),
        maxKeyHint: document.getElementById("maxKeyHint"),

        startOverlay: document.getElementById("startOverlay"),
        startDifficultyControl: document.getElementById("startDifficultyControl"),
        startSpeedControl: document.getElementById("startSpeedControl"),
        playBtn: document.getElementById("playBtn"),

        gameOverOverlay: document.getElementById("gameOverOverlay"),
        newBestBadge: document.getElementById("newBestBadge"),
        gameOverSubtitle: document.getElementById("gameOverSubtitle"),
        summaryScore: document.getElementById("summaryScore"),
        summaryCompleted: document.getElementById("summaryCompleted"),
        summaryBest: document.getElementById("summaryBest"),
        replaySeqBtn: document.getElementById("replaySeqBtn"),
        playAgainBtn: document.getElementById("playAgainBtn"),

        speedControl: document.getElementById("speedControl"),
        volumeControl: document.getElementById("volumeControl"),
        volumeSlider: document.getElementById("volumeSlider"),
        muteBtn: document.getElementById("muteBtn"),
        soundOnIcon: document.getElementById("soundOnIcon"),
        soundOffIcon: document.getElementById("soundOffIcon"),
        restartBtn: document.getElementById("restartBtn"),
        controlsToggleBtn: document.getElementById("controlsToggleBtn"),
        controlsPanel: document.getElementById("controlsPanel"),
        difficultyControl: document.getElementById("difficultyControl"),
    };

    const state = {
        settings: loadSettings(),
        engine: null,
        sound: new SoundEngine(),
        playerInput: [],
        acceptingInput: false,
        phase: "idle", // "idle" | "watching" | "input" | "transition" | "gameover" | "replaying"
        runId: 0,
        score: 0,
        pendingPoints: 0,
        bestScore: 0,
        lastFailedAt: -1,
        padButtons: [],
        resizeTimer: null,
        lastNonZeroVolume: 70,
    };

    function currentDifficulty() {
        return DIFFICULTIES[state.settings.difficulty] || DIFFICULTIES.easy;
    }

    function currentPadCount() {
        return currentDifficulty().padCount;
    }

    function bestScoreKey() {
        return state.settings.difficulty;
    }

    function activeTiming() {
        const divisor = state.settings.speed || 1;
        return {
            baseTone: Math.round(BASE_TIMING.baseTone / divisor),
            minTone: Math.round(BASE_TIMING.minTone / divisor),
            stepDrop: Math.round(BASE_TIMING.stepDrop / divisor),
            gap: Math.round(BASE_TIMING.gap / divisor),
            goodWait: Math.round(BASE_TIMING.goodWait / divisor),
            startWait: Math.round(BASE_TIMING.startWait / divisor),
        };
    }

    state.engine = new MosesSaysEngine(currentPadCount());
    state.sound.setVolume(state.settings.volume);
    if (state.settings.volume > 0) {
        state.lastNonZeroVolume = state.settings.volume;
    }
    state.bestScore = loadBestScore(bestScoreKey());

    function activePalette() {
        return DEFAULT_PALETTE;
    }

    function sleep(ms, expectedRunId) {
        return new Promise((resolve) => {
            window.setTimeout(() => {
                resolve(state.runId === expectedRunId);
            }, ms);
        });
    }

    function cancelActiveRun() {
        state.runId += 1;
        state.acceptingInput = false;
        for (const btn of state.padButtons) {
            btn.classList.remove("lit", "wrong-flash");
        }
        return state.runId;
    }

    function setStatus(text, visualState = "idle") {
        dom.statusText.textContent = text;
        dom.statusPill.dataset.state = visualState;
    }

    function updateHeader() {
        const diff = currentDifficulty();
        const speedTag = state.settings.speed > 1 ? ` \u00b7 ${state.settings.speed}\u00d7` : "";
        dom.modeBadge.textContent = `${diff.label} \u00b7 ${diff.padCount} Pads${speedTag}`;
        dom.roundValue.textContent = String(state.engine.getSizeOfSequence());
        dom.scoreValue.textContent = String(state.score);
        dom.bestValue.textContent = String(state.bestScore);
        dom.maxKeyHint.textContent = String(diff.padCount);

        const isMuted = state.settings.volume === 0;
        dom.volumeControl.classList.toggle("is-muted", isMuted);
        dom.volumeSlider.value = String(state.settings.volume);
        dom.volumeSlider.style.setProperty("--vol-pct", `${state.settings.volume}%`);
        dom.muteBtn.setAttribute("aria-pressed", String(isMuted));
        dom.soundOnIcon.classList.toggle("hidden", isMuted);
        dom.soundOffIcon.classList.toggle("hidden", !isMuted);

        dom.restartBtn.disabled = state.phase === "idle";
    }

    function updateProgressDots() {
        const total = state.engine.getSizeOfSequence();
        const done = state.playerInput.length;
        dom.progressTrack.innerHTML = "";

        if (state.phase === "idle" || total === 0) {
            return;
        }

        const visibleCount = Math.min(total, MAX_VISIBLE_DOTS);
        const startIndex = Math.max(0, total - visibleCount);

        if (startIndex > 0) {
            const label = document.createElement("span");
            label.className = "progress-overflow";
            label.textContent = `${done}/${total}`;
            dom.progressTrack.appendChild(label);
        }

        for (let i = startIndex; i < total; i++) {
            const dot = document.createElement("span");
            dot.className = "progress-dot";
            if (i === state.lastFailedAt) {
                dot.classList.add("wrong");
            } else if (i < done) {
                dot.classList.add("done");
            } else if (i === done && state.phase === "input") {
                dot.classList.add("current");
            }
            dom.progressTrack.appendChild(dot);
        }
    }

    const GRID_DIMENSIONS = {
        4: {cols: 2, rows: 2},
        9: {cols: 3, rows: 3},
    };

    function applyGridLayout() {
        const count = currentPadCount();
        const dims = GRID_DIMENSIONS[count];
        if (!dims) {
            dom.padGrid.style.gridTemplateColumns = "";
            dom.padGrid.style.gridTemplateRows = "";
            return;
        }
        dom.padGrid.style.gridTemplateColumns = `repeat(${dims.cols}, minmax(0, 1fr))`;
        dom.padGrid.style.gridTemplateRows = `repeat(${dims.rows}, minmax(0, 1fr))`;
    }

    function buildPizzaSlicePath(cx, cy, innerR, outerR, startDeg, endDeg) {
        const toRad = (deg) => (deg * Math.PI) / 180;
        const x1 = cx + outerR * Math.cos(toRad(startDeg));
        const y1 = cy + outerR * Math.sin(toRad(startDeg));
        const x2 = cx + outerR * Math.cos(toRad(endDeg));
        const y2 = cy + outerR * Math.sin(toRad(endDeg));
        const x3 = cx + innerR * Math.cos(toRad(endDeg));
        const y3 = cy + innerR * Math.sin(toRad(endDeg));
        const x4 = cx + innerR * Math.cos(toRad(startDeg));
        const y4 = cy + innerR * Math.sin(toRad(startDeg));
        const largeArc = endDeg - startDeg > 180 ? 1 : 0;

        return [
            `M ${x1.toFixed(2)} ${y1.toFixed(2)}`,
            `A ${outerR} ${outerR} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`,
            `L ${x3.toFixed(2)} ${y3.toFixed(2)}`,
            `A ${innerR} ${innerR} 0 ${largeArc} 0 ${x4.toFixed(2)} ${y4.toFixed(2)}`,
            "Z",
        ].join(" ");
    }

    function renderPizzaWheel(count, palette) {
        const SVG_NS = "http://www.w3.org/2000/svg";
        const size = 600;
        const cx = size / 2;
        const cy = size / 2;
        const outerR = 278;
        const innerR = 46;
        const gapDeg = 3.2;
        const sliceDeg = 360 / count;
        const startOffset = -90; // Slice 1 starts at 12 o'clock

        const svg = document.createElementNS(SVG_NS, "svg");
        svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
        svg.setAttribute("class", "pizza-wheel");
        svg.setAttribute("role", "group");
        svg.setAttribute("aria-label", "Moses Says pizza slice pads");

        const defs = document.createElementNS(SVG_NS, "defs");
        svg.appendChild(defs);

        // Subtle dark outer tray circle
        const tray = document.createElementNS(SVG_NS, "circle");
        tray.setAttribute("cx", String(cx));
        tray.setAttribute("cy", String(cy));
        tray.setAttribute("r", String(outerR + 12));
        tray.setAttribute("class", "pizza-tray");
        svg.appendChild(tray);

        for (let id = 1; id <= count; id++) {
            const baseColor = palette[id - 1] || DEFAULT_PALETTE[(id - 1) % DEFAULT_PALETTE.length];
            const lightColor = shadeHex(baseColor, 0.24);
            const darkColor = shadeHex(baseColor, -0.09);
            const inkColor = getContrastColor(baseColor);
            const noteName = NOTE_NAMES[id - 1] || "";

            const gradId = `slice-grad-${id}`;
            const grad = document.createElementNS(SVG_NS, "radialGradient");
            grad.setAttribute("id", gradId);
            grad.setAttribute("cx", "50%");
            grad.setAttribute("cy", "50%");
            grad.setAttribute("r", "55%");
            grad.setAttribute("gradientUnits", "userSpaceOnUse");
            grad.setAttribute("fx", String(cx));
            grad.setAttribute("fy", String(cy));

            const stop1 = document.createElementNS(SVG_NS, "stop");
            stop1.setAttribute("offset", "15%");
            stop1.setAttribute("stop-color", lightColor);
            const stop2 = document.createElementNS(SVG_NS, "stop");
            stop2.setAttribute("offset", "85%");
            stop2.setAttribute("stop-color", baseColor);
            const stop3 = document.createElementNS(SVG_NS, "stop");
            stop3.setAttribute("offset", "100%");
            stop3.setAttribute("stop-color", darkColor);
            grad.appendChild(stop1);
            grad.appendChild(stop2);
            grad.appendChild(stop3);
            defs.appendChild(grad);

            const a0 = startOffset + (id - 1) * sliceDeg + gapDeg / 2;
            const a1 = startOffset + id * sliceDeg - gapDeg / 2;
            const midRad = (((a0 + a1) / 2) * Math.PI) / 180;
            const labelR = (innerR + outerR) * 0.56;
            const lx = cx + labelR * Math.cos(midRad);
            const ly = cy + labelR * Math.sin(midRad);

            const group = document.createElementNS(SVG_NS, "g");
            group.setAttribute("class", "pad pizza-slice");
            group.setAttribute("role", "button");
            group.setAttribute("tabindex", "0");
            group.dataset.id = String(id);
            group.setAttribute("aria-label", `Pad ${id}${noteName ? `, note ${noteName}` : ""}`);
            group.style.setProperty("--pad-base", baseColor);
            group.style.setProperty("--pad-glow", shadeHex(baseColor, 0.15));
            group.style.setProperty("--pad-ink", inkColor);

            const path = document.createElementNS(SVG_NS, "path");
            path.setAttribute("d", buildPizzaSlicePath(cx, cy, innerR, outerR, a0, a1));
            path.setAttribute("fill", `url(#${gradId})`);
            path.setAttribute("class", "slice-shape");
            group.appendChild(path);

            const label = document.createElementNS(SVG_NS, "text");
            label.setAttribute("x", lx.toFixed(2));
            label.setAttribute("y", (ly - (noteName ? 8 : 0)).toFixed(2));
            label.setAttribute("class", "pad-label slice-label");
            label.setAttribute("fill", inkColor);
            label.textContent = String(id);
            group.appendChild(label);

            if (noteName) {
                const note = document.createElementNS(SVG_NS, "text");
                note.setAttribute("x", lx.toFixed(2));
                note.setAttribute("y", (ly + 24).toFixed(2));
                note.setAttribute("class", "pad-note slice-note");
                note.setAttribute("fill", inkColor);
                note.textContent = noteName;
                group.appendChild(note);
            }

            group.addEventListener("pointerdown", (e) => {
                if (e.button !== 0 && e.pointerType === "mouse") return;
                handlePlayerPress(id, e);
            });

            group.addEventListener("keydown", (e) => {
                if (e.key === " " || e.key === "Enter") {
                    e.preventDefault();
                    handlePlayerPress(id, null);
                }
            });

            state.padButtons.push(group);
            svg.appendChild(group);
        }

        // Subtle center hub button accent
        const hub = document.createElementNS(SVG_NS, "circle");
        hub.setAttribute("cx", String(cx));
        hub.setAttribute("cy", String(cy));
        hub.setAttribute("r", String(innerR - 6));
        hub.setAttribute("class", "pizza-hub");
        svg.appendChild(hub);

        dom.padGrid.appendChild(svg);
    }

    function renderPads() {
        const count = currentPadCount();
        const palette = activePalette();
        const isPizza = count === 6;

        dom.padGrid.innerHTML = "";
        dom.padGrid.classList.toggle("pizza-mode", isPizza);
        state.padButtons = [];

        if (isPizza) {
            renderPizzaWheel(count, palette);
            applyGridLayout();
            updateGridInteractiveState();
            return;
        }

        for (let id = 1; id <= count; id++) {
            const baseColor = palette[id - 1] || DEFAULT_PALETTE[(id - 1) % DEFAULT_PALETTE.length];
            const lightColor = shadeHex(baseColor, 0.22);
            const darkColor = shadeHex(baseColor, -0.1);
            const inkColor = getContrastColor(baseColor);
            const noteName = NOTE_NAMES[id - 1] || "";

            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "pad";
            btn.dataset.id = String(id);
            btn.setAttribute("aria-label", `Pad ${id}${noteName ? `, note ${noteName}` : ""}`);
            btn.style.setProperty("--pad-base", baseColor);
            btn.style.setProperty("--pad-light", lightColor);
            btn.style.setProperty("--pad-dark", darkColor);
            btn.style.setProperty("--pad-glow", shadeHex(baseColor, 0.15));
            btn.style.setProperty("--pad-ink", inkColor);

            const label = document.createElement("span");
            label.className = "pad-label";
            label.textContent = String(id);
            btn.appendChild(label);

            if (noteName) {
                const note = document.createElement("span");
                note.className = "pad-note";
                note.textContent = noteName;
                btn.appendChild(note);
            }

            btn.addEventListener("pointerdown", (e) => {
                if (e.button !== 0 && e.pointerType === "mouse") return;
                handlePlayerPress(id, e);
            });

            btn.addEventListener("click", (e) => {
                // Allow keyboard Enter/Space activation when pad itself is focused.
                if (e.detail === 0) {
                    handlePlayerPress(id, null);
                }
            });

            state.padButtons.push(btn);
            dom.padGrid.appendChild(btn);
        }

        applyGridLayout();
        updateGridInteractiveState();
    }

    function updateGridInteractiveState() {
        dom.padGrid.classList.toggle("disabled", !state.acceptingInput);
    }

    function spawnRipple(btn, pointerEvent) {
        if (btn.classList.contains("pizza-slice")) return;
        const rect = btn.getBoundingClientRect();
        const x = pointerEvent ? pointerEvent.clientX - rect.left : rect.width / 2;
        const y = pointerEvent ? pointerEvent.clientY - rect.top : rect.height / 2;

        const ripple = document.createElement("span");
        ripple.className = "pad-ripple";
        ripple.style.left = `${x}px`;
        ripple.style.top = `${y}px`;
        btn.appendChild(ripple);
        ripple.addEventListener("animationend", () => ripple.remove(), {once: true});
    }

    function flashPad(id, durationMs, pointerEvent = null) {
        const btn = state.padButtons[id - 1];
        if (!btn) return;
        btn.classList.add("lit");
        spawnRipple(btn, pointerEvent);
        state.sound.playPad(id, durationMs);
        window.setTimeout(() => {
            btn.classList.remove("lit");
        }, durationMs);
    }

    async function flashPadBlocking(id, durationMs, expectedRunId) {
        const btn = state.padButtons[id - 1];
        if (!btn || state.runId !== expectedRunId) return false;
        btn.classList.add("lit");
        spawnRipple(btn, null);
        state.sound.playPad(id, durationMs);
        const alive = await sleep(durationMs, expectedRunId);
        btn.classList.remove("lit");
        return alive;
    }

    async function startNewGame(waitForSound = null) {
        state.sound.unlock();
        dom.startOverlay.classList.add("hidden");
        dom.gameOverOverlay.classList.add("hidden");

        const runId = cancelActiveRun();
        state.engine.setNumberOfOptions(currentPadCount());
        state.playerInput = [];
        state.score = 0;
        state.pendingPoints = 0;
        state.lastFailedAt = -1;
        state.phase = "watching";
        updateHeader();
        updateGridInteractiveState();
        updateProgressDots();
        setStatus("Get Ready...", "watching");

        await state.sound.ensureReady();
        if (waitForSound) {
            await waitForSound;
            if (state.runId !== runId) return;
        } else {
            const alive = await sleep(activeTiming().startWait, runId);
            if (!alive) return;
        }
        await playCurrentRound(runId);
    }

    async function playCurrentRound(expectedRunId) {
        if (state.runId !== expectedRunId) return;

        state.acceptingInput = false;
        state.phase = "watching";
        updateGridInteractiveState();

        const sequence = state.engine.getSequence();
        const round = sequence.length;
        const shownSpeedLevel = state.settings.speed;
        const speed = activeTiming();
        const toneMs = Math.max(speed.minTone, speed.baseTone - (round - 1) * speed.stepDrop);

        state.pendingPoints = 0;
        updateHeader();
        updateProgressDots();
        setStatus("Watch Carefully...", "watching");

        let minSpeedShown = shownSpeedLevel;
        for (let i = 0; i < sequence.length; i++) {
            minSpeedShown = Math.min(minSpeedShown, state.settings.speed);
            const alive = await flashPadBlocking(sequence[i], toneMs, expectedRunId);
            if (!alive) return;
            const gapAlive = await sleep(speed.gap, expectedRunId);
            if (!gapAlive) return;
        }

        if (state.runId !== expectedRunId) return;
        // Lock points based on the speed actually shown, released only on round clear.
        state.pendingPoints = minSpeedShown;
        state.phase = "input";
        state.acceptingInput = true;
        updateGridInteractiveState();
        updateProgressDots();
        setStatus(`Your Turn! (${round} to Go)`, "input");
    }

    async function replayMissedSequence() {
        if (state.phase !== "gameover" && state.phase !== "replaying") return;
        state.sound.unlock();
        dom.gameOverOverlay.classList.add("hidden");

        const runId = cancelActiveRun();
        state.phase = "replaying";
        updateGridInteractiveState();
        setStatus("Replaying Sequence...", "watching");

        const sequence = state.engine.getSequence();
        const speed = activeTiming();
        const toneMs = Math.max(speed.minTone, Math.round(360 / (state.settings.speed || 1)));

        const startAlive = await sleep(320, runId);
        if (!startAlive) return;

        for (let i = 0; i < sequence.length; i++) {
            const alive = await flashPadBlocking(sequence[i], toneMs, runId);
            if (!alive) return;
            const gapAlive = await sleep(speed.gap, runId);
            if (!gapAlive) return;
        }

        if (state.runId !== runId) return;
        state.phase = "gameover";
        setStatus("Wrong Button!", "error");
        dom.gameOverOverlay.classList.remove("hidden");
    }

    async function handlePlayerPress(id, pointerEvent) {
        if (!state.acceptingInput || state.phase !== "input") return;

        state.sound.unlock();
        state.playerInput.push(id);
        const ok = state.engine.checkSequenceSoFar(state.playerInput);

        if (!ok) {
            const runId = cancelActiveRun();
            state.phase = "gameover";
            state.pendingPoints = 0;
            state.lastFailedAt = state.playerInput.length - 1;
            updateGridInteractiveState();
            updateProgressDots();

            const btn = state.padButtons[id - 1];
            if (btn) {
                btn.classList.add("wrong-flash");
                window.setTimeout(() => btn.classList.remove("wrong-flash"), 420);
            }

            const reachedRound = state.engine.getSizeOfSequence();
            const completed = Math.max(0, reachedRound - 1);
            const isNewBest = state.score > state.bestScore;
            if (isNewBest) {
                state.bestScore = state.score;
                saveBestScore(bestScoreKey(), state.bestScore);
            }

            state.sound.playFail();
            updateHeader();
            setStatus("Wrong Button!", "error");

            dom.summaryScore.textContent = String(state.score);
            dom.summaryCompleted.textContent = String(completed);
            dom.summaryBest.textContent = String(state.bestScore);
            dom.newBestBadge.classList.toggle("hidden", !isNewBest);
            dom.gameOverSubtitle.textContent =
                completed === 0
                    ? "So close! Give it another try."
                    : `Cleared ${completed} round${completed === 1 ? "" : "s"} for ${state.score} pt${state.score === 1 ? "" : "s"}.`;

            const alive = await sleep(360, runId);
            if (!alive) return;
            dom.gameOverOverlay.classList.remove("hidden");
            dom.playAgainBtn.focus();
            return;
        }

        // Valid press!
        flashPad(id, 240, pointerEvent);

        const targetLength = state.engine.getSizeOfSequence();
        if (state.playerInput.length === targetLength) {
            const runId = cancelActiveRun();
            state.phase = "transition";
            updateGridInteractiveState();

            const pointsEarned = state.pendingPoints;
            state.pendingPoints = 0;
            state.score += pointsEarned;
            if (state.score > state.bestScore) {
                state.bestScore = state.score;
                saveBestScore(bestScoreKey(), state.bestScore);
            }

            updateProgressDots();
            state.playerInput = [];
            state.engine.rollNext();
            updateHeader();
            setStatus(`Nice! +${pointsEarned} Pt${pointsEarned === 1 ? "" : "s"}`, "success");

            dom.stage.classList.remove("round-clear");
            // Reflow to retrigger round-clear animation cleanly
            void dom.stage.offsetWidth;
            dom.stage.classList.add("round-clear");

            const alive = await sleep(activeTiming().goodWait, runId);
            if (!alive) return;
            await playCurrentRound(runId);
        } else {
            updateProgressDots();
            const remaining = targetLength - state.playerInput.length;
            setStatus(`Your Turn! (${remaining} Left)`, "input");
        }
    }

    function setVolumeLevel(val) {
        const clamped = Math.max(0, Math.min(100, Math.round(Number(val) || 0)));
        if (clamped > 0) {
            state.lastNonZeroVolume = clamped;
        }
        state.settings.volume = clamped;
        state.sound.setVolume(clamped);
        saveSettings(state.settings);
        updateHeader();
    }

    function toggleMute() {
        if (state.settings.volume > 0) {
            state.lastNonZeroVolume = state.settings.volume;
            setVolumeLevel(0);
        } else {
            setVolumeLevel(state.lastNonZeroVolume || 70);
        }
    }

    function syncSettingsControls() {
        [dom.difficultyControl, dom.startDifficultyControl].forEach((group) => {
            group.querySelectorAll(".seg-btn").forEach((btn) => {
                const isSelected = btn.dataset.value === state.settings.difficulty;
                btn.classList.toggle("active", isSelected);
                btn.setAttribute("aria-checked", String(isSelected));
            });
        });
        [dom.speedControl, dom.startSpeedControl].forEach((group) => {
            group.querySelectorAll(".seg-btn").forEach((btn) => {
                const isSelected = Number(btn.dataset.value) === state.settings.speed;
                btn.classList.toggle("active", isSelected);
                btn.setAttribute("aria-checked", String(isSelected));
            });
        });
    }

    function applyDifficulty(difficultyKey) {
        if (!Object.prototype.hasOwnProperty.call(DIFFICULTIES, difficultyKey)) return;
        if (difficultyKey === state.settings.difficulty) return;
        const wasInGame = state.phase !== "idle";
        state.settings.difficulty = difficultyKey;
        saveSettings(state.settings);
        state.bestScore = loadBestScore(bestScoreKey());

        cancelActiveRun();
        state.engine.setNumberOfOptions(currentPadCount());
        state.playerInput = [];
        state.score = 0;
        state.pendingPoints = 0;
        state.lastFailedAt = -1;

        renderPads();
        syncSettingsControls();

        if (wasInGame) {
            startNewGame();
        } else {
            state.phase = "idle";
            updateHeader();
            updateProgressDots();
            setStatus("Press Play to Begin", "idle");
            dom.gameOverOverlay.classList.add("hidden");
            dom.startOverlay.classList.remove("hidden");
        }
    }

    function applySpeed(level) {
        const num = Number(level);
        if (!SPEED_LEVELS.includes(num)) return;
        if (num === state.settings.speed) return;
        state.settings.speed = num;
        saveSettings(state.settings);
        updateHeader();
        syncSettingsControls();
    }

    function setControlsOpen(isOpen) {
        if (!dom.controlsPanel || !dom.controlsToggleBtn) return;
        dom.controlsPanel.classList.toggle("is-open", isOpen);
        dom.controlsToggleBtn.setAttribute("aria-expanded", String(isOpen));
    }

    function handleKeyDown(e) {
        if (e.metaKey || e.ctrlKey || e.altKey) return;

        const key = e.key.toLowerCase();

        if (key === "escape" && dom.controlsPanel && dom.controlsPanel.classList.contains("is-open")) {
            setControlsOpen(false);
            return;
        }

        if (key === "m") {
            toggleMute();
            return;
        }

        if (key === "r" && state.phase !== "idle") {
            startNewGame();
            return;
        }

        if (key === " " || key === "enter") {
            if (!dom.startOverlay.classList.contains("hidden") || !dom.gameOverOverlay.classList.contains("hidden")) {
                e.preventDefault();
                startNewGame();
                return;
            }
        }

        if (key >= "1" && key <= "9") {
            const id = Number(key);
            if (id <= currentPadCount() && state.acceptingInput) {
                e.preventDefault();
                handlePlayerPress(id, null);
            }
        }
    }

// --- Event wiring ---

    dom.playBtn.addEventListener("click", () => {
        const startSoundDone = state.sound.initSoundHackForPlayer();
        startNewGame(startSoundDone);
    });
    dom.playAgainBtn.addEventListener("click", () => startNewGame());
    dom.replaySeqBtn.addEventListener("click", () => replayMissedSequence());
    dom.restartBtn.addEventListener("click", () => {
        if (state.phase === "idle") return;
        startNewGame();
    });
    if (dom.controlsToggleBtn && dom.controlsPanel) {
        dom.controlsToggleBtn.addEventListener("click", () => {
            setControlsOpen(!dom.controlsPanel.classList.contains("is-open"));
        });
    }
    dom.speedControl.addEventListener("click", (e) => {
        const btn = e.target.closest(".seg-btn");
        if (!btn) return;
        applySpeed(btn.dataset.value);
    });

    dom.startSpeedControl.addEventListener("click", (e) => {
        const btn = e.target.closest(".seg-btn");
        if (!btn) return;
        applySpeed(btn.dataset.value);
    });

    dom.muteBtn.addEventListener("click", () => toggleMute());
    dom.volumeSlider.addEventListener("input", (e) => setVolumeLevel(e.target.value));

    dom.difficultyControl.addEventListener("click", (e) => {
        const btn = e.target.closest(".seg-btn");
        if (!btn) return;
        applyDifficulty(btn.dataset.value);
    });

    dom.startDifficultyControl.addEventListener("click", (e) => {
        const btn = e.target.closest(".seg-btn");
        if (!btn) return;
        applyDifficulty(btn.dataset.value);
    });

    window.addEventListener("keydown", handleKeyDown);

    window.addEventListener("resize", () => {
        window.clearTimeout(state.resizeTimer);
        state.resizeTimer = window.setTimeout(applyGridLayout, 60);
    });

// --- Boot ---
    syncSettingsControls();
    updateHeader();
    renderPads();
    updateProgressDots();
})();
