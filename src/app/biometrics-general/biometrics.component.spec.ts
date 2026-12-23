import { BehaviorSubject } from "rxjs";

import { BiometricsGeneralComponent } from "./biometrics.component";
import { FaceCaptureService } from "app/services/face-capture.service";
import { CaptureSignalsService } from "app/services/capture-signals.service";
import { installCameraRelease, MediaStreamService } from "app/services/media-stream.service";

describe("BiometricsGeneralComponent camera release", () => {
    let component: BiometricsGeneralComponent;
    let faceCapture: FaceCaptureService;
    let host: HTMLDivElement;
    let video: HTMLVideoElement;
    let stream: MediaStream;

    function canvasStream(): MediaStream {
        const canvas = document.createElement("canvas");
        canvas.width = 8;
        canvas.height = 8;
        canvas.getContext("2d")?.fillRect(0, 0, 8, 8);
        return canvas.captureStream();
    }

    function tracksEnded(media: MediaStream): boolean {
        return media.getTracks().length > 0 && media.getTracks().every((track) => track.readyState === "ended");
    }

    beforeEach(() => {
        host = document.createElement("div");
        document.body.appendChild(host);
        stream = canvasStream();
        video = document.createElement("video");
        video.srcObject = stream;
        host.appendChild(video);

        const media = new MediaStreamService();
        faceCapture = new FaceCaptureService({ encryptMessage: async () => "pgp-face" } as any, media, {} as any);
        spyOn(faceCapture, "encryptCapturePayload").and.resolveTo("pgp-face");

        component = new BiometricsGeneralComponent(
            { markForCheck() {} } as any,
            {} as any,
            media,
            { listen: () => () => undefined } as any,
            { translate: (key: string) => key } as any,
            { getDeviceData: () => ({ time: 250 }) } as any,
            { nativeElement: host } as any,
            faceCapture
        );

        component.webcamRef = { nativeVideoElement: video } as any;
        component.response = { isLoading: false, isFailed: false };
        component.face = { minHeight: 240, minPixels: 240, successPosition: 0, threshold: 0.25 };
        component.camera = {
            hasPermissions: true,
            isLoading: false,
            isLowQuality: false,
            configuration: faceCapture.buildCameraConfiguration({ displayMode: "portrait" }),
            dimensions: {
                video: { max: { height: 8, width: 8 }, height: 8, width: 8 },
                real: { height: 8, width: 8, offsetX: 0, offsetY: 0 },
                result: { height: 8, width: 8, offsetX: 0, offsetY: 0 },
            },
        };
        component.maskResultCanvasRef = { nativeElement: document.createElement("canvas") };
        component.ToSendCanvasRef = { nativeElement: document.createElement("canvas") };
    });

    afterEach(() => {
        component.ngOnDestroy();
        host.remove();
    });

    it("stops every track and clears the video when capture succeeds", async () => {
        const emitted: string[] = [];
        component.imageCaptured.subscribe((value) => emitted.push(value));
        const source = document.createElement("canvas");
        source.width = 8;
        source.height = 8;
        source.getContext("2d")?.fillRect(0, 0, 8, 8);

        (component as any)._takePictureLiveness(source);
        await Promise.resolve();

        expect(tracksEnded(stream)).toBeTrue();
        expect(video.srcObject).toBeNull();
        expect(emitted).toEqual(["pgp-face"]);
        expect((component as any)._intervals).toEqual({});
    });

    it("stops tracks when capture fails", () => {
        component.cameraError({ mediaStreamError: { name: "NotAllowedError" } } as any);

        expect(tracksEnded(stream)).toBeTrue();
        expect(video.srcObject).toBeNull();
        expect(component.camera.hasPermissions).toBeFalse();
    });

    it("stops tracks and cancels detection when the view is destroyed", async () => {
        const getUserMedia = spyOn(navigator.mediaDevices, "getUserMedia").and.callFake(() => Promise.reject(new Error("camera opened")));
        let fired = false;
        (component as any)._intervals.detectFace = setInterval(() => {
            fired = true;
        }, 15);
        (component as any)._intervals.checkNgxVideo = setInterval(() => undefined, 15);

        component.ngOnDestroy();
        await new Promise((resolve) => setTimeout(resolve, 40));

        expect(getUserMedia).not.toHaveBeenCalled();
        expect(fired).toBeFalse();
        expect(tracksEnded(stream)).toBeTrue();
        expect(video.srcObject).toBeNull();
        expect((component as any)._intervals).toEqual({});
    });

    it("stops a stream assigned after release", () => {
        component.ngOnDestroy();

        const late = canvasStream();
        video.srcObject = late;

        expect(video.srcObject).toBeNull();
        expect(tracksEnded(late)).toBeTrue();
    });

    it("does not run a second detection while one is in flight, and ignores it after release", async () => {
        let finish: (faces: any[]) => void = () => undefined;
        const pending = new Promise<any[]>((resolve) => {
            finish = resolve;
        });
        const detect = spyOn(faceCapture, "detectFacesWithLandmarks").and.returnValue(pending);
        component.webcamRef = { nativeVideoElement: { readyState: 4, videoWidth: 1280, videoHeight: 720 } } as any;

        const first = (component as any)._detectFace();
        const second = (component as any)._detectFace();
        expect(detect).toHaveBeenCalledTimes(1);
        expect(detect).toHaveBeenCalledWith(jasmine.anything(), 0.2);

        component.ngOnDestroy();
        finish!([]);
        await first;
        await second;

        expect(component.response.base64Image).toBeUndefined();
        expect(detect).toHaveBeenCalledTimes(1);
    });

    it("schedules the next SsdMobilenetv1 pass 1000ms after the current one finishes", async () => {
        const delays: number[] = [];
        spyOn(window, "setTimeout").and.callFake(((handler: TimerHandler, timeout?: number) => {
            delays.push(timeout ?? 0);
            return 1;
        }) as any);
        const detect = spyOn(faceCapture, "detectFacesWithLandmarks").and.resolveTo([]);
        component.webcamRef = { nativeVideoElement: { readyState: 4, videoWidth: 1280, videoHeight: 720 } } as any;

        await (component as any)._detectFace();

        expect(detect).toHaveBeenCalledTimes(1);
        expect(delays).toEqual([1000]);
    });

    it("stops every track of a getUserMedia stream that resolves after unmount", async () => {
        const tracks = ["video", "audio"].map((kind) => ({
            kind,
            readyState: "live",
            stop: jasmine.createSpy(`stop-${kind}`).and.callFake(function (this: { readyState: string }) {
                this.readyState = "ended";
            }),
        }));
        const late = { getTracks: () => tracks } as unknown as MediaStream;
        let resolveLate: (stream: MediaStream) => void = () => undefined;
        spyOn(navigator.mediaDevices, "getUserMedia").and.callFake(() => new Promise<MediaStream>((resolve) => (resolveLate = resolve)));
        installCameraRelease();

        const opening = navigator.mediaDevices.getUserMedia({ video: true });
        component.ngOnDestroy();
        resolveLate(late);

        await opening.then(
            () => fail("the camera should have been cancelled"),
            () => undefined
        );

        tracks.forEach((track) => expect(track.stop).toHaveBeenCalled());
    });
});

describe("BiometricsGeneralComponent camera startup", () => {
    it("arms the preview before face models load and keeps the same ideal constraints", async () => {
        const host = document.createElement("div");
        document.body.appendChild(host);
        const models = new BehaviorSubject<boolean | null>(null);
        const media = new MediaStreamService();
        const faceCapture = new FaceCaptureService({ encryptMessage: async () => "pgp" } as any, media, new CaptureSignalsService());
        spyOn(faceCapture, "inspectStream").and.resolveTo({ videoInputs: [] } as any);

        const component = new BiometricsGeneralComponent(
            { markForCheck() {}, detectChanges() {} } as any,
            {} as any,
            media,
            { listen: () => () => undefined } as any,
            { translate: (key: string) => key } as any,
            { getDeviceData: () => ({ time: 250 }), faceapi$: models.asObservable() } as any,
            { nativeElement: host } as any,
            faceCapture
        );
        component.displayMode = "portrait";

        const started = performance.now();
        const opening = component.ngOnInit();
        const configuration = component.camera.configuration;
        const armedAt = performance.now();

        expect(configuration.width).toEqual({ ideal: 1920 });
        expect(configuration.height).toEqual({ ideal: 1080 });
        expect(configuration.frameRate).toEqual({ ideal: 30 });
        expect(JSON.stringify(configuration)).not.toContain("exact");
        expect((component as any)._intervals.checkNgxVideo).toBeTruthy();
        expect((component as any)._modelsReady).toBeFalse();
        expect(armedAt - started).toBeLessThan(250);

        models.next(true);
        await opening;

        expect(component.camera.configuration).toBe(configuration);
        expect((component as any)._modelsReady).toBeTrue();

        const video = document.createElement("video");
        Object.defineProperty(video, "readyState", { get: () => 2 });
        Object.defineProperty(video, "videoWidth", { get: () => 1920 });
        Object.defineProperty(video, "videoHeight", { get: () => 1080 });
        Object.defineProperty(video, "clientWidth", { get: () => 320 });
        Object.defineProperty(video, "clientHeight", { get: () => 400 });
        component.webcamRef = { nativeVideoElement: video } as any;
        component.maskResultCanvasRef = { nativeElement: document.createElement("canvas") };
        const detect = spyOn(faceCapture, "detectFacesWithLandmarks").and.resolveTo([]);

        (component as any)._checkVideoStreamReady();
        await Promise.resolve();

        expect(component.camera.isLoading).toBeFalse();
        expect(detect).toHaveBeenCalled();
        expect(armedAt - started).toBeLessThan(250);

        component.ngOnDestroy();
        host.remove();
    });
});

describe("BiometricsGeneralComponent without face models (#232)", () => {
    function open(models: BehaviorSubject<boolean | null>) {
        const host = document.createElement("div");
        const media = new MediaStreamService();
        const releaseAll = spyOn(media, "releaseAll");
        const faceCapture = new FaceCaptureService({ encryptMessage: async () => "pgp" } as any, media, new CaptureSignalsService());
        const component = new BiometricsGeneralComponent(
            { markForCheck() {}, detectChanges() {} } as any,
            {} as any,
            media,
            { listen: () => () => undefined } as any,
            { translate: (key: string) => key } as any,
            { getDeviceData: () => ({ time: 250 }), faceapi$: models.asObservable() } as any,
            { nativeElement: host } as any,
            faceCapture
        );
        const canNavigate = jasmine.createSpy("canNavigate");
        const error = jasmine.createSpy("error");

        component.canNavigate.subscribe(canNavigate);
        component.error.subscribe(error);
        void component.ngOnInit();

        return { component, canNavigate, error, releaseAll };
    }

    it("keeps waiting while the models are still loading", () => {
        const { component, releaseAll } = open(new BehaviorSubject<boolean | null>(null));

        expect(component.modelsFailed).toBeFalse();
        expect(releaseAll).not.toHaveBeenCalled();

        component.ngOnDestroy();
    });

    it("turns the camera off and shows the message when the models cannot run", () => {
        const models = new BehaviorSubject<boolean | null>(null);
        const { component, canNavigate, error, releaseAll } = open(models);

        models.next(false);

        expect(component.modelsFailed).toBeTrue();
        expect(releaseAll).toHaveBeenCalled();
        expect((component as any)._intervals.checkNgxVideo).toBeFalsy();
        expect(canNavigate).toHaveBeenCalledWith(true);
        // The screen shows its own message. Parents would replace it with a generic one.
        expect(error).not.toHaveBeenCalled();

        component.ngOnDestroy();
    });

    it("shows the message right away when the models had already failed", () => {
        const { component } = open(new BehaviorSubject<boolean | null>(false));

        expect(component.modelsFailed).toBeTrue();

        component.ngOnDestroy();
    });
});

describe("BiometricsGeneralComponent getting ready and camera format (#262)", () => {
    let component: any;
    let models: BehaviorSubject<boolean | null>;
    let faceCapture: FaceCaptureService;
    let video: HTMLVideoElement;
    let host: HTMLElement;
    let format: { width: number; height: number };

    beforeEach(() => {
        host = document.createElement("div");
        document.body.appendChild(host);
        models = new BehaviorSubject<boolean | null>(null);
        const media = new MediaStreamService();
        faceCapture = new FaceCaptureService({ encryptMessage: async () => "pgp" } as any, media, new CaptureSignalsService());
        spyOn(faceCapture, "inspectStream").and.resolveTo({ videoInputs: [] } as any);

        component = new BiometricsGeneralComponent(
            { markForCheck() {}, detectChanges() {} } as any,
            {} as any,
            media,
            { listen: () => () => undefined } as any,
            { translate: (key: string) => key } as any,
            { getDeviceData: () => ({ time: 250 }), faceapi$: models.asObservable() } as any,
            { nativeElement: host } as any,
            faceCapture
        );

        format = { width: 1280, height: 720 };
        video = document.createElement("video");
        Object.defineProperty(video, "readyState", { get: () => 2 });
        Object.defineProperty(video, "videoWidth", { get: () => format.width });
        Object.defineProperty(video, "videoHeight", { get: () => format.height });
        // The element keeps the size of the old format until Angular draws it again.
        Object.defineProperty(video, "clientWidth", { get: () => 789 });
        Object.defineProperty(video, "clientHeight", { get: () => 444 });

        void component.ngOnInit();
        component.camera.dimensions.video.max = { width: 789, height: 444 };
        component.webcamRef = { nativeVideoElement: video };
        component.maskResultCanvasRef = { nativeElement: document.createElement("canvas") };
    });

    afterEach(() => {
        component.ngOnDestroy();
        host.remove();
    });

    const ovalCenter = () => component.face.video.center.x;

    it("moves the oval to the center of the new frame when the camera goes from 16:9 to 4:3", () => {
        component._checkVideoStreamReady();
        expect(component.camera.dimensions.video.width).toBe(789);
        expect(ovalCenter()).toBeCloseTo(394.5);

        format = { width: 1280, height: 960 };
        video.dispatchEvent(new Event("resize"));

        expect(component.camera.dimensions.video.width).toBe(592);
        expect(component.camera.dimensions.video.height).toBe(444);
        expect(ovalCenter()).toBe(296);
        expect(component.maskResultCanvasRef.nativeElement.width).toBe(592);
    });

    it("grows back when the camera returns to 16:9", () => {
        format = { width: 1280, height: 960 };
        component._checkVideoStreamReady();
        expect(component.camera.dimensions.video.width).toBe(592);

        format = { width: 1280, height: 720 };
        video.dispatchEvent(new Event("resize"));

        expect(component.camera.dimensions.video.width).toBe(789);
    });

    it("keeps the oval as it is when the camera repeats the size it already had", () => {
        component._checkVideoStreamReady();
        const mask = spyOn(component, "_drawOvalCenterAndMask");

        video.dispatchEvent(new Event("resize"));

        expect(mask).not.toHaveBeenCalled();
    });

    it("looks at the face again right after a format change", () => {
        const detect = spyOn(faceCapture, "detectFacesWithLandmarks").and.returnValue(new Promise(() => undefined));
        component._checkVideoStreamReady();
        component._modelsReady = true;
        expect(detect).not.toHaveBeenCalled();

        format = { width: 1280, height: 960 };
        video.dispatchEvent(new Event("resize"));

        expect(detect).toHaveBeenCalledTimes(1);
    });

    it("ignores a format change after the camera was released", () => {
        component._checkVideoStreamReady();
        component._releaseCamera();

        format = { width: 1280, height: 960 };
        video.dispatchEvent(new Event("resize"));

        expect(component.camera.dimensions.video.width).toBe(789);
    });

    it("says it is getting ready until both the camera and the models are ready", () => {
        spyOn(faceCapture, "detectFacesWithLandmarks").and.returnValue(new Promise(() => undefined));
        expect(component.preparing).toBeTrue();

        component._checkVideoStreamReady();
        expect(component.preparing).toBeTrue();

        models.next(true);
        expect(component.preparing).toBeFalse();
    });

    it("does not say it is getting ready when the models cannot run", () => {
        models.next(false);

        expect(component.preparing).toBeFalse();
        expect(component.modelsFailed).toBeTrue();
    });

    it("stops showing the face as placed when nobody is in front of the camera", async () => {
        component._checkVideoStreamReady();
        component.faceFramed = true;
        spyOn(faceCapture, "detectFacesWithLandmarks").and.resolveTo([]);
        const oval = spyOn(component, "_drawStatusOval");

        await component._detectFace();

        expect(component.faceFramed).toBeFalse();
        expect(component.errorFace.title).toBe("zelf_keys.biometrics.errors.no_face_detected");
        expect(oval).toHaveBeenCalledWith(jasmine.anything(), false);
    });
});
