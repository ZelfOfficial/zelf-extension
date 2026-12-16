import { Injectable } from "@angular/core";

/** What the camera frames looked like during one capture. Numbers only: no image leaves this service. */
export interface FrameAnalysisSummary {
    durationMs: number;
    sampledFrames: number;
    fps: number;
    /** Coefficient of variation of the interval between frames. 0 = perfect rhythm. */
    rhythmJitter: number;
    /** Frames the camera delivered while the page was busy. */
    missedFrames: number;
    /** Share of frames that are byte-for-byte the previous one. */
    duplicateRatio: number;
    /** Every frame is the same image: a photo fed as video, or a frozen camera. */
    staticFeed: boolean;
    /** Frames that are byte-for-byte an earlier, non-adjacent one: a short video in a loop. */
    repeatedFrames: number;
    /** Share of 8×8 blocks with zero change between two different frames. High in recompressed video. */
    frozenBlockRatio: number | null;
    /** How much the nose moved, in face widths. 0 for a photo. */
    headMotion: number | null;
    /** Widest change of eye opening seen between detections. */
    eyeOpennessRange: number | null;
}

export interface FrameSample {
    time: number;
    presentedFrames: number;
    /** Luminance of the sampled patches, one byte per pixel, patches side by side. */
    luma: Uint8Array;
}

interface LandmarkPoint {
    x: number;
    y: number;
}

/** The part of face-api's 68-point result used here. */
export interface FrameLandmarks {
    imageWidth?: number;
    getNose: () => LandmarkPoint[];
    getLeftEye: () => LandmarkPoint[];
    getRightEye: () => LandmarkPoint[];
}

export const PATCH_SIZE = 48;
/** Centers as a share of the frame: the face, and four places that are usually background. */
const PATCH_CENTERS: ReadonlyArray<readonly [number, number]> = [
    [0.5, 0.45],
    [0.12, 0.15],
    [0.88, 0.15],
    [0.12, 0.75],
    [0.88, 0.75],
];
export const SAMPLE_WIDTH = PATCH_SIZE * PATCH_CENTERS.length;

const BLOCK = 8;
/** Below this contrast the picture has no detail (covered lens, black frame) and says nothing about the source. */
const MIN_CONTRAST = 6;
const STATIC_MIN_MS = 1200;
const STATIC_MIN_FRAMES = 10;
const REPEAT_MIN_GAP_MS = 400;
/** About 10 s at 30 fps; older frames are forgotten. */
const MAX_HISTORY = 300;

/** 32-bit FNV-1a. A real sensor never repeats its noise, so two equal hashes mean the same source frame. */
export function hashLuma(luma: Uint8Array): number {
    let hash = 0x811c9dc5;

    for (let i = 0; i < luma.length; i++) {
        hash ^= luma[i];
        hash = Math.imul(hash, 0x01000193);
    }

    return hash >>> 0;
}

export function lumaContrast(luma: Uint8Array): number {
    if (!luma.length) return 0;

    let sum = 0;
    let squares = 0;

    for (const value of luma) {
        sum += value;
        squares += value * value;
    }

    const mean = sum / luma.length;

    return Math.sqrt(Math.max(0, squares / luma.length - mean * mean));
}

/** Frozen and total 8×8 blocks between two samples. Clipped blocks (pure black or white) are left out. */
export function countFrozenBlocks(previous: Uint8Array, current: Uint8Array, width = SAMPLE_WIDTH): { frozen: number; total: number } {
    const height = Math.floor(current.length / width);
    let frozen = 0;
    let total = 0;

    for (let by = 0; by + BLOCK <= height; by += BLOCK) {
        for (let bx = 0; bx + BLOCK <= width; bx += BLOCK) {
            let changed = false;
            let clipped = true;

            for (let y = by; y < by + BLOCK; y++) {
                for (let x = bx; x < bx + BLOCK; x++) {
                    const value = current[y * width + x];

                    if (value > 4 && value < 251) clipped = false;
                    if (value !== previous[y * width + x]) changed = true;
                }
            }

            if (clipped) continue;

            total++;
            if (!changed) frozen++;
        }
    }

    return { frozen, total };
}

function standardDeviation(values: number[]): number {
    if (values.length < 2) return 0;

    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;

    return Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
}

function eyeOpenness(eye: LandmarkPoint[]): number | null {
    if (eye.length < 6) return null;

    const distance = (a: LandmarkPoint, b: LandmarkPoint) => Math.hypot(a.x - b.x, a.y - b.y);
    const width = distance(eye[0], eye[3]);

    return width ? (distance(eye[1], eye[5]) + distance(eye[2], eye[4])) / (2 * width) : null;
}

function rgbToLuma(first: number, green: number, third: number, isBgr = false): number {
    const red = isBgr ? third : first;
    const blue = isBgr ? first : third;

    return (red * 77 + green * 150 + blue * 29) >> 8;
}

function round(value: number, digits = 4): number {
    return Number(value.toFixed(digits));
}

/** Accumulates the samples of one capture. Keeps hashes and counters, never the pictures. */
export class FrameAnalysis {
    private _firstTime = 0;
    private _lastTime = 0;
    private _lastPresented = 0;
    private _lastLuma: Uint8Array | null = null;
    private _lastHash = 0;
    private _samples = 0;
    private _missed = 0;
    private _duplicates = 0;
    private _repeated = 0;
    private _contrast = 0;
    private _frozen = 0;
    private _blocks = 0;
    private readonly _intervals: number[] = [];
    private readonly _seen = new Map<number, number>();
    private readonly _nose: LandmarkPoint[] = [];
    private readonly _eyes: number[] = [];

    addFrame(sample: FrameSample): void {
        const hash = hashLuma(sample.luma);

        this._contrast = Math.max(this._contrast, lumaContrast(sample.luma));

        if (!this._lastLuma) {
            this._firstTime = sample.time;
        } else {
            const steps = Math.max(1, sample.presentedFrames - this._lastPresented);

            this._missed += steps - 1;
            this._intervals.push((sample.time - this._lastTime) / steps);
            if (this._intervals.length > MAX_HISTORY) this._intervals.shift();

            if (hash === this._lastHash) {
                this._duplicates++;
            } else {
                const seenAt = this._seen.get(hash);
                const blocks = countFrozenBlocks(this._lastLuma, sample.luma);

                if (seenAt !== undefined && sample.time - seenAt >= REPEAT_MIN_GAP_MS) this._repeated++;

                this._frozen += blocks.frozen;
                this._blocks += blocks.total;
            }
        }

        this._seen.delete(hash);
        this._seen.set(hash, sample.time);
        if (this._seen.size > MAX_HISTORY) this._seen.delete(this._seen.keys().next().value as number);

        this._samples++;
        this._lastTime = sample.time;
        this._lastPresented = sample.presentedFrames;
        this._lastLuma = sample.luma;
        this._lastHash = hash;
    }

    addLandmarks(landmarks: FrameLandmarks): void {
        const nose = landmarks.getNose()[3];
        const width = landmarks.imageWidth || 0;

        if (nose && width) this._nose.push({ x: nose.x / width, y: nose.y / width });

        const left = eyeOpenness(landmarks.getLeftEye());
        const right = eyeOpenness(landmarks.getRightEye());

        if (left !== null && right !== null) this._eyes.push((left + right) / 2);
    }

    summary(): FrameAnalysisSummary | null {
        if (this._samples < 2) return null;

        const durationMs = this._lastTime - this._firstTime;
        const meanInterval = this._intervals.reduce((sum, value) => sum + value, 0) / this._intervals.length;
        const hasDetail = this._contrast >= MIN_CONTRAST;

        return {
            durationMs: Math.round(durationMs),
            sampledFrames: this._samples,
            fps: meanInterval > 0 ? round(1000 / meanInterval, 1) : 0,
            rhythmJitter: meanInterval > 0 ? round(standardDeviation(this._intervals) / meanInterval) : 0,
            missedFrames: this._missed,
            duplicateRatio: round(this._duplicates / (this._samples - 1)),
            staticFeed:
                hasDetail &&
                this._samples >= STATIC_MIN_FRAMES &&
                durationMs >= STATIC_MIN_MS &&
                this._duplicates === this._samples - 1,
            repeatedFrames: hasDetail ? this._repeated : 0,
            frozenBlockRatio: hasDetail && this._blocks ? round(this._frozen / this._blocks) : null,
            headMotion:
                this._nose.length > 1
                    ? round(Math.hypot(standardDeviation(this._nose.map((p) => p.x)), standardDeviation(this._nose.map((p) => p.y))), 5)
                    : null,
            eyeOpennessRange: this._eyes.length > 1 ? round(Math.max(...this._eyes) - Math.min(...this._eyes)) : null,
        };
    }
}

/**
 * #95: watches the preview while the person frames their face and measures rhythm, repeated frames and sensor noise.
 * Everything stays on the device; the result is part of the capture signals.
 */
@Injectable({ providedIn: "root" })
export class FrameAnalysisService {
    private _video: HTMLVideoElement | null = null;
    private _callback = 0;
    private _analysis: FrameAnalysis | null = null;
    private _canvas: HTMLCanvasElement | null = null;

    /** Follows this preview from now on. Calling it again for the same preview changes nothing. */
    watch(video: HTMLVideoElement): void {
        if (this._video === video) return;

        this.stop();

        if (typeof video.requestVideoFrameCallback !== "function") return;

        this._video = video;
        this._analysis = new FrameAnalysis();
        this._next();
    }

    addLandmarks(landmarks: FrameLandmarks | null | undefined): void {
        if (!landmarks || !this._analysis) return;

        try {
            this._analysis.addLandmarks(landmarks);
        } catch {
            /* A signal is never a reason to stop a capture. */
        }
    }

    summary(): FrameAnalysisSummary | null {
        return this._analysis?.summary() ?? null;
    }

    /** Stops reading frames. The last summary stays available until the next preview. */
    stop(video?: HTMLVideoElement | null): void {
        if (!this._video || (video && video !== this._video)) return;

        this._video.cancelVideoFrameCallback?.(this._callback);
        this._video = null;
        this._canvas = null;
    }

    private _next(): void {
        const video = this._video;

        if (!video) return;

        this._callback = video.requestVideoFrameCallback(async (now, metadata) => {
            if (this._video !== video) return;

            const analysis = this._analysis;

            try {
                const luma = await this._readLuma(video);

                if (luma) analysis?.addFrame({ time: metadata.captureTime ?? now, presentedFrames: metadata.presentedFrames, luma });
            } catch {
                /* A signal is never a reason to stop a capture. */
            }

            if (this._video === video) this._next();
        });
    }

    /** Small patches at camera resolution: scaling the picture down would average the sensor noise away. */
    private async _readLuma(video: HTMLVideoElement): Promise<Uint8Array | null> {
        const { videoWidth, videoHeight } = video;

        if (videoWidth < PATCH_SIZE || videoHeight < PATCH_SIZE) return null;

        // Even positions, because most cameras store color once every two pixels.
        const start = (size: number, center: number) =>
            2 * Math.floor(Math.min(size - PATCH_SIZE, Math.max(0, size * center - PATCH_SIZE / 2)) / 2);
        const patches = PATCH_CENTERS.map(([cx, cy]) => ({ x: start(videoWidth, cx), y: start(videoHeight, cy) }));

        return (await this._readFromFrame(video, patches)) ?? this._readFromCanvas(video, patches);
    }

    /** Reads only the patches of the camera frame. About 0.1 ms at 1080p, against 2 ms or more through a canvas. */
    private async _readFromFrame(video: HTMLVideoElement, patches: LandmarkPoint[]): Promise<Uint8Array | null> {
        if (typeof VideoFrame !== "function") return null;

        const frame = new VideoFrame(video);

        try {
            const format = frame.format;
            const isRgb = !!format && /^(RGB|BGR)[AX]$/.test(format);

            // Any other 8-bit format starts with the luminance plane. 10 and 12-bit ones go through the canvas.
            if (!format || !(isRgb || /^(NV12A?|I420A?|I422A?|I444A?)$/.test(format))) return null;

            const luma = new Uint8Array(SAMPLE_WIDTH * PATCH_SIZE);

            for (const [index, patch] of patches.entries()) {
                const options = {
                    rect: {
                        x: patch.x + (frame.visibleRect?.x ?? 0),
                        y: patch.y + (frame.visibleRect?.y ?? 0),
                        width: PATCH_SIZE,
                        height: PATCH_SIZE,
                    },
                };
                const data = new Uint8Array(frame.allocationSize(options));
                const [{ offset, stride }] = await frame.copyTo(data, options);

                for (let y = 0; y < PATCH_SIZE; y++) {
                    for (let x = 0; x < PATCH_SIZE; x++) {
                        const from = offset + y * stride + (isRgb ? x * 4 : x);

                        luma[y * SAMPLE_WIDTH + index * PATCH_SIZE + x] = isRgb
                            ? rgbToLuma(data[from], data[from + 1], data[from + 2], format.startsWith("BGR"))
                            : data[from];
                    }
                }
            }

            return luma;
        } catch {
            return null;
        } finally {
            frame.close();
        }
    }

    private _readFromCanvas(video: HTMLVideoElement, patches: LandmarkPoint[]): Uint8Array | null {
        if (!this._canvas) {
            this._canvas = document.createElement("canvas");
            this._canvas.width = SAMPLE_WIDTH;
            this._canvas.height = PATCH_SIZE;
        }

        // In the GPU on purpose: `willReadFrequently` would copy the whole camera frame to read these few pixels.
        const context = this._canvas.getContext("2d", { willReadFrequently: false });

        if (!context) return null;

        patches.forEach(({ x, y }, index) =>
            context.drawImage(video, x, y, PATCH_SIZE, PATCH_SIZE, index * PATCH_SIZE, 0, PATCH_SIZE, PATCH_SIZE)
        );

        const { data } = context.getImageData(0, 0, SAMPLE_WIDTH, PATCH_SIZE);

        return Uint8Array.from({ length: SAMPLE_WIDTH * PATCH_SIZE }, (_, i) => rgbToLuma(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]));
    }
}
