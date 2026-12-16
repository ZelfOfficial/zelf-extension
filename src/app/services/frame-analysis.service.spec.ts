import { CaptureSignalReport, CaptureSignalsService } from "./capture-signals.service";
import { FaceCaptureService } from "./face-capture.service";
import { FrameAnalysis, FrameAnalysisService, FrameAnalysisSummary, PATCH_SIZE, SAMPLE_WIDTH } from "./frame-analysis.service";

/** #95: rhythm, repeated frames and sensor noise while the person frames their face. */
describe("FrameAnalysis (#95)", () => {
    const SIZE = SAMPLE_WIDTH * PATCH_SIZE;

    /** Repeatable pseudo-random numbers, so a failure can be reproduced. */
    function random(seed: number): () => number {
        let state = seed;

        return () => {
            state = (Math.imul(state, 1664525) + 1013904223) >>> 0;

            return state / 2 ** 32;
        };
    }

    /** A picture with detail; `shift` moves it sideways, like a head. */
    function picture(shift = 0): Uint8Array {
        return Uint8Array.from({ length: SIZE }, (_, i) => 110 + Math.round(60 * Math.sin(((i % SAMPLE_WIDTH) + shift) / 9)));
    }

    function withNoise(luma: Uint8Array, next: () => number, level = 2): Uint8Array {
        return luma.map((value) => value + Math.round((next() - 0.5) * 2 * level));
    }

    function run(frames: Uint8Array[], intervalMs: (i: number) => number = () => 33.3): FrameAnalysisSummary {
        const analysis = new FrameAnalysis();
        let time = 0;

        frames.forEach((luma, i) => {
            analysis.addFrame({ time, presentedFrames: i + 1, luma });
            time += intervalMs(i);
        });

        return analysis.summary() as FrameAnalysisSummary;
    }

    const times = (count: number) => Array.from({ length: count }, (_, i) => i);

    it("a person in front of a real camera raises nothing, even sitting still", () => {
        const next = random(1);
        const still = run(times(75).map(() => withNoise(picture(), next)));
        const moving = run(times(75).map((i) => withNoise(picture(i / 5), next)));

        for (const result of [still, moving]) {
            expect(result.staticFeed).toBeFalse();
            expect(result.repeatedFrames).toBe(0);
            expect(result.frozenBlockRatio).toBeLessThan(0.05);
        }
    });

    it("a dim real camera that repeats each frame (15 fps sent as 30) is not a static feed nor a loop", () => {
        const next = random(2);
        const sensor = times(40).map(() => withNoise(picture(), next));
        const result = run(sensor.flatMap((frame) => [frame, frame]));

        expect(result.duplicateRatio).toBeGreaterThan(0.45);
        expect(result.staticFeed).toBeFalse();
        expect(result.repeatedFrames).toBe(0);
    });

    it("a photo sent as video is a static feed", () => {
        const result = run(times(60).map(() => picture()));

        expect(result.staticFeed).toBeTrue();
        expect(result.duplicateRatio).toBe(1);
    });

    it("waits for enough frames and time before calling it static", () => {
        expect(run(times(5).map(() => picture()), () => 400).staticFeed).toBeFalse();
        expect(run(times(20).map(() => picture())).staticFeed).toBeFalse();
    });

    it("a covered lens is not a photo", () => {
        expect(run(times(60).map(() => new Uint8Array(SIZE).fill(2))).staticFeed).toBeFalse();
    });

    it("a short video in a loop repeats its frames", () => {
        const next = random(3);
        const clip = times(30).map((i) => withNoise(picture(i), next));
        const result = run([...clip, ...clip, ...clip]);

        expect(result.repeatedFrames).toBeGreaterThan(50);
        expect(result.staticFeed).toBeFalse();
    });

    it("recompressed video leaves most blocks untouched between frames", () => {
        const base = picture();
        const result = run(
            times(60).map((i) => {
                const frame = base.slice();

                // Only the patch over the face changes; the background is copied from the previous frame.
                for (let p = 0; p < SIZE; p++) if (p % SAMPLE_WIDTH < PATCH_SIZE) frame[p] += i % 7;

                return frame;
            })
        );

        expect(result.frozenBlockRatio).toBeGreaterThan(0.6);
        expect(result.staticFeed).toBeFalse();
    });

    it("measures rhythm, and counts the frames it could not look at", () => {
        const next = random(4);
        const frames = times(60).map(() => withNoise(picture(), next));
        const steady = run(frames);
        const uneven = run(frames, (i) => (i % 2 ? 28 : 39));

        expect(steady.fps).toBeCloseTo(30, 0);
        expect(steady.rhythmJitter).toBeLessThan(0.001);
        expect(uneven.rhythmJitter).toBeGreaterThan(0.1);

        const analysis = new FrameAnalysis();
        analysis.addFrame({ time: 0, presentedFrames: 1, luma: frames[0] });
        analysis.addFrame({ time: 333, presentedFrames: 11, luma: frames[1] });
        expect(analysis.summary()).toEqual(jasmine.objectContaining({ missedFrames: 9, fps: 30 }));
    });

    it("measures how much the head and the eyes moved", () => {
        const face = (x: number, open: number) => {
            const eye = [
                { x: 0, y: 0 },
                { x: 3, y: -open },
                { x: 7, y: -open },
                { x: 10, y: 0 },
                { x: 7, y: open },
                { x: 3, y: open },
            ];

            return { imageWidth: 200, getNose: () => times(9).map(() => ({ x, y: 50 })), getLeftEye: () => eye, getRightEye: () => eye };
        };
        const read = (faces: ReturnType<typeof face>[]) => {
            const analysis = new FrameAnalysis();

            faces.forEach((item) => analysis.addLandmarks(item));
            analysis.addFrame({ time: 0, presentedFrames: 1, luma: picture() });
            analysis.addFrame({ time: 33, presentedFrames: 2, luma: picture(1) });

            return analysis.summary() as FrameAnalysisSummary;
        };

        const photo = read([face(100, 2), face(100, 2), face(100, 2)]);
        expect(photo.headMotion).toBe(0);
        expect(photo.eyeOpennessRange).toBe(0);

        const person = read([face(100, 2), face(103, 0.4), face(98, 2)]);
        expect(person.headMotion).toBeGreaterThan(0.005);
        expect(person.eyeOpennessRange).toBeGreaterThan(0.2);
    });

    describe("in the capture report", () => {
        const base = { reasons: ["phone_bridge_camera"], riskLevel: "medium", virtualCamera: false } as unknown as CaptureSignalReport;
        const frames = { staticFeed: false, repeatedFrames: 0, frozenBlockRatio: 0.1 } as FrameAnalysisSummary;
        const merge = (change: Partial<FrameAnalysisSummary>, report = base) => new CaptureSignalsService().withFrameAnalysis(report, { ...frames, ...change });

        it("adds each reason and its risk without touching the camera report", () => {
            expect(merge({})).toEqual(jasmine.objectContaining({ riskLevel: "medium", reasons: ["phone_bridge_camera"] }));
            expect(merge({ staticFeed: true })).toEqual(jasmine.objectContaining({ riskLevel: "high", reasons: ["phone_bridge_camera", "static_feed"] }));
            expect(merge({ repeatedFrames: 3 }).reasons).toContain("repeated_frames");
            expect(merge({ repeatedFrames: 2 }).riskLevel).toBe("medium");
            expect(merge({ frozenBlockRatio: 0.8 }, { ...base, riskLevel: "low" })).toEqual(jasmine.objectContaining({ riskLevel: "medium" }));
            expect(base.reasons).toEqual(["phone_bridge_camera"]);
        });
    });

    describe("on a live preview", () => {
        let video: HTMLVideoElement;
        let timer: ReturnType<typeof setInterval>;
        let service: FaceCaptureService;

        async function preview(draw: (context: CanvasRenderingContext2D, frame: number) => void): Promise<void> {
            const canvas = document.createElement("canvas");
            canvas.width = 640;
            canvas.height = 480;
            const context = canvas.getContext("2d") as CanvasRenderingContext2D;
            let frame = 0;

            draw(context, frame);
            video = document.createElement("video");
            video.muted = true;
            video.srcObject = canvas.captureStream(30);
            document.body.appendChild(video);
            timer = setInterval(() => draw(context, ++frame), 33);
            await video.play();
        }

        beforeEach(() => {
            const signals = new CaptureSignalsService();
            spyOn(signals, "collectSignals").and.resolveTo({ reasons: [], riskLevel: "low" } as unknown as CaptureSignalReport);
            service = new FaceCaptureService({} as any, { stopStream: () => undefined } as any, signals, new FrameAnalysisService());
        });

        afterEach(() => {
            clearInterval(timer);
            service.releaseVideo(video);
            video.remove();
        });

        function drawPhoto(context: CanvasRenderingContext2D): void {
            const gradient = context.createLinearGradient(0, 0, 640, 480);
            gradient.addColorStop(0, "#222");
            gradient.addColorStop(1, "#eee");
            context.fillStyle = gradient;
            context.fillRect(0, 0, 640, 480);
        }

        it("tells a photo from a picture that changes, and keeps the result after the camera is off", async () => {
            await preview(drawPhoto);
            await service.inspectStream(video);
            await new Promise((resolve) => setTimeout(resolve, 1700));
            service.releaseVideo(video);

            const photo = service.lastSignalReport;
            expect(photo?.frames?.staticFeed).toBeTrue();
            expect(photo?.reasons).toEqual(["static_feed"]);
            expect(photo?.riskLevel).toBe("high");

            clearInterval(timer);
            video.remove();
            await preview((context, frame) => {
                drawPhoto(context);
                for (let i = 0; i < 400; i++) {
                    context.fillStyle = `rgba(${(i * 37 + frame * 53) % 255}, 90, 120, 0.2)`;
                    context.fillRect((i * 97 + frame * 31) % 640, (i * 61 + frame * 17) % 480, 24, 24);
                }
            });
            await service.inspectStream(video);
            await new Promise((resolve) => setTimeout(resolve, 1700));
            service.releaseVideo(video);

            expect(service.lastSignalReport?.frames?.staticFeed).withContext("the photo of before must not be carried over").toBeFalse();
            expect(service.lastSignalReport?.reasons).not.toContain("static_feed");
        }, 8000);

        it("gives the same verdict through the canvas when the browser can't read the frame directly", async () => {
            const direct = spyOn(VideoFrame.prototype, "copyTo").and.rejectWith(new Error("unsupported"));
            const canvas = spyOn(CanvasRenderingContext2D.prototype, "getImageData").and.callThrough();

            await preview(drawPhoto);
            await service.inspectStream(video);
            await new Promise((resolve) => setTimeout(resolve, 1700));
            service.releaseVideo(video);

            expect(direct).toHaveBeenCalled();
            expect(canvas).toHaveBeenCalled();
            expect(service.lastSignalReport?.frames?.staticFeed).toBeTrue();
        });

        it("stops reading frames when the camera is released", async () => {
            await preview(drawPhoto);
            await service.inspectStream(video);
            const read = spyOn(VideoFrame.prototype, "copyTo").and.callThrough();
            await new Promise((resolve) => setTimeout(resolve, 300));
            expect(read).toHaveBeenCalled();

            service.releaseVideo(video);
            await new Promise((resolve) => setTimeout(resolve, 50));
            read.calls.reset();
            await new Promise((resolve) => setTimeout(resolve, 200));
            expect(read).not.toHaveBeenCalled();
        });
    });
});
