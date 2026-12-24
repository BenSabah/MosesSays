/**
 * Pure JavaScript port of BenSabah/MosesSays MosesSaysEngine.java.
 * Manages sequence generation, validation, and game-over state.
 */
class MosesSaysEngine {
    /**
     * @param {number} numberOfOptions Number of selectable pads (1..N).
     */
    constructor(numberOfOptions = 6) {
        this.numberOfOptions = numberOfOptions;
        this.sequence = [];
        this.gameOver = false;
        this.hasGuessedLast = false;
        this.resetGame();
    }

    /**
     * Appends a new random pad ID (1..numberOfOptions) if the previous round was cleared.
     * @returns {number | null} The newly appended value, or null if not ready.
     */
    rollNext() {
        if (!this.hasGuessedLast) {
            return null;
        }
        const next = Math.floor(Math.random() * this.numberOfOptions) + 1;
        this.sequence.push(next);
        this.hasGuessedLast = false;
        return next;
    }

    /**
     * Returns a shallow copy of the current target sequence.
     * @returns {number[]}
     */
    getSequence() {
        return this.sequence.slice();
    }

    /**
     * Checks the player's progress so far against the target sequence.
     * @param {number[]} progress
     * @returns {boolean}
     */
    checkSequenceSoFar(progress) {
        return this._checkSequence(progress, progress.length);
    }

    /**
     * Checks the player's input against the full target sequence.
     * @param {number[]} progress
     * @returns {boolean}
     */
    checkSequenceFull(progress) {
        return this._checkSequence(progress, this.sequence.length);
    }

    /**
     * @param {number[]} progress
     * @param {number} untilIndex
     * @returns {boolean}
     */
    _checkSequence(progress, untilIndex) {
        if (this.gameOver) {
            return false;
        }
        if (progress.length > this.sequence.length || progress.length < untilIndex) {
            this.gameOver = true;
            return false;
        }
        for (let i = 0; i < untilIndex; i++) {
            if (this.sequence[i] !== progress[i]) {
                this.gameOver = true;
                return false;
            }
        }
        if (untilIndex === this.sequence.length) {
            this.hasGuessedLast = true;
        }
        return true;
    }

    isGameOver() {
        return this.gameOver;
    }

    getSizeOfSequence() {
        return this.sequence.length;
    }

    getNumberOfOptions() {
        return this.numberOfOptions;
    }

    setNumberOfOptions(count) {
        this.numberOfOptions = count;
        this.resetGame();
    }

    resetGame() {
        this.sequence.length = 0;
        this.hasGuessedLast = true;
        this.gameOver = false;
        this.rollNext();
    }
}
