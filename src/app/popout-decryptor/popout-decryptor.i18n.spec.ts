import { PopoutDecryptorComponent } from "./popout-decryptor.component";

/** #254: the messages over the camera come from the language files, not from the code. */
describe("PopoutDecryptorComponent camera messages (#254)", () => {
    function component(faces: unknown[]): any {
        const instance = Object.create(PopoutDecryptorComponent.prototype);

        return Object.assign(instance, {
            _translocoService: { translate: (key: string) => `[${key}]` },
            _changeDetectorRef: { markForCheck: () => undefined, detectChanges: () => undefined },
            _faceCaptureService: { detectFacesWithLandmarks: () => Promise.resolve(faces) },
            _drawOvalCenterAndMask: () => undefined,
            _drawStatusOval: () => undefined,
            webcamRef: { nativeVideoElement: {} },
            maskResultCanvasRef: { nativeElement: { getContext: () => ({}) } },
            response: {},
            camera: { dimensions: { real: { height: 480, width: 640, offsetX: 0 } } },
            face: {
                minPixels: 240,
                threshold: 0.25,
                successPosition: 0,
                real: { center: { x: 320, y: 240 }, margin: { x: 10, y: 10 } },
            },
        });
    }

    it("translates the title and the hint when there is no face", async () => {
        const popout = component([]);

        await popout._detectFace();

        expect(popout.errorFace).toEqual(
            jasmine.objectContaining({
                title: "[zelf_keys.biometrics.errors.no_face_detected]",
                subtitle: "[zelf_keys.biometrics.errors.look_at_camera]",
            })
        );
    });

    it("translates the title and the hint when the face is off center or far away", () => {
        const popout = component([]);

        popout._isFaceCentered({ x: 10, y: 10 });
        expect(popout.errorFace).toEqual(
            jasmine.objectContaining({ title: "[liveness.center_your_face]", subtitle: "[liveness.center_your_face_subtitle]" })
        );

        popout._isFaceClose({ imageHeight: 20, imageWidth: 20 });
        expect(popout.errorFace).toEqual(
            jasmine.objectContaining({ title: "[liveness.get_closer]", subtitle: "[liveness.get_closer_subtitle]" })
        );
    });
});
