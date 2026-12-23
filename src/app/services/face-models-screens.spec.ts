import { PopoutDecryptorComponent } from "app/popout-decryptor/popout-decryptor.component";
import { DataBiometricsComponent } from "app/zelf-keys/shared/data-biometrics/data-biometrics.component";

/** Pass and the decryptor run their own face loop, apart from biometrics-general (#232). */
[
    { name: "DataBiometricsComponent", type: DataBiometricsComponent },
    { name: "PopoutDecryptorComponent", type: PopoutDecryptorComponent },
].forEach(({ name, type }) => {
    describe(`${name} face models (#232)`, () => {
        let detect: jasmine.Spy;
        let finish: (faces: unknown[]) => void;
        let component: any;

        beforeEach(() => {
            detect = jasmine.createSpy("detect").and.callFake(() => new Promise((resolve) => (finish = resolve)));
            component = Object.create(type.prototype);
            Object.assign(component, {
                _changeDetectorRef: { markForCheck() {}, detectChanges() {} },
                _faceCaptureService: { detectFacesWithLandmarks: detect, stopCameraStream: jasmine.createSpy("stop").and.resolveTo() },
                _intervals: {},
                _translocoService: { translate: (key: string) => key },
                response: { base64Image: "", isLoading: false },
                webcamRef: { nativeVideoElement: { readyState: 4 } },
            });
        });

        it("runs one detection at a time, however often the timer fires", async () => {
            const first = component._detectFace();
            await component._detectFace();
            await component._detectFace();

            expect(detect).toHaveBeenCalledTimes(1);

            finish([]);
            await first;
            void component._detectFace();

            expect(detect).toHaveBeenCalledTimes(2);
        });

        it("can detect again after a detection fails", async () => {
            spyOn(console, "error");
            detect.and.rejectWith(new Error("load model before inference"));

            await component._detectFace();
            await component._detectFace();

            expect(detect).toHaveBeenCalledTimes(2);
        });

        it("says it is getting ready until both the camera and the models are ready (#262)", () => {
            component._modelsReady = false;
            component._previewReady = true;
            expect(component.preparing).toBeTrue();

            component._modelsReady = true;
            component._previewReady = false;
            expect(component.preparing).toBeTrue();

            component._previewReady = true;
            expect(component.preparing).toBeFalse();

            component._modelsReady = false;
            component.modelsFailed = true;
            expect(component.preparing).toBeFalse();
        });

        it("turns the camera off and shows the message when the models cannot run", () => {
            component._failModels();

            expect(component.modelsFailed).toBeTrue();
            expect(component._faceCaptureService.stopCameraStream).toHaveBeenCalled();
            expect([component.apiError, component.error].join(" ")).toContain("liveness.face_unavailable");
        });
    });
});
