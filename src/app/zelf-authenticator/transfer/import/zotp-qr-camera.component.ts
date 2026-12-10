import { CommonModule } from "@angular/common";
import { AfterViewInit, Component, ElementRef, EventEmitter, NgZone, OnDestroy, Output, ViewChild } from "@angular/core";
import { TranslocoModule } from "@jsverse/transloco";
import jsQR from "jsqr";

/** How often a frame is read: enough for a phone held up to the camera, light on the CPU. */
const SCAN_INTERVAL_MS = 200;

/**
 * Reads the Google Authenticator export QR with the computer's camera (#190): the phone shows the
 * QR and Google Authenticator does not allow screenshots of it on Android. Emits the QR text once.
 */
@Component({
    imports: [CommonModule, TranslocoModule],
    selector: "zotp-qr-camera",
    styleUrls: ["./zotp-qr-camera.component.scss"],
    template: `
        <div class="zotp-qr-camera" *transloco="let t">
            <video #video class="zotp-qr-camera__video" autoplay muted playsinline></video>
            <div class="zotp-qr-camera__frame" aria-hidden="true"></div>
            <p class="zotp-qr-camera__hint">{{ t("zotp.transfer.camera_hint") }}</p>
        </div>
    `,
})
export class ZotpQrCameraComponent implements AfterViewInit, OnDestroy {
    @ViewChild("video", { static: true }) private _video!: ElementRef<HTMLVideoElement>;

    @Output() scanned = new EventEmitter<string>();
    @Output() failed = new EventEmitter<unknown>();

    private _stream: MediaStream | null = null;
    private _timer: ReturnType<typeof setInterval> | null = null;
    private _canvas = document.createElement("canvas");
    private _done = false;

    constructor(private _zone: NgZone) {}

    async ngAfterViewInit(): Promise<void> {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });

            if (this._done) {
                stream.getTracks().forEach((track) => track.stop());

                return;
            }

            this._stream = stream;
            this._video.nativeElement.srcObject = stream;
            await this._video.nativeElement.play().catch(() => undefined);
            this._zone.runOutsideAngular(() => {
                this._timer = setInterval(() => this._scanFrame(), SCAN_INTERVAL_MS);
            });
        } catch (error) {
            if (!this._done) this.failed.emit(error);
        }
    }

    ngOnDestroy(): void {
        this._stop();
    }

    private _scanFrame(): void {
        const video = this._video.nativeElement;

        if (this._done || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth) return;

        const context = this._canvas.getContext("2d", { willReadFrequently: true });

        if (!context) return;

        this._canvas.width = video.videoWidth;
        this._canvas.height = video.videoHeight;
        context.drawImage(video, 0, 0, this._canvas.width, this._canvas.height);

        const image = context.getImageData(0, 0, this._canvas.width, this._canvas.height);
        const code = jsQR(image.data, image.width, image.height, { inversionAttempts: "dontInvert" });

        if (!code?.data) return;

        this._stop();
        this._zone.run(() => this.scanned.emit(code.data));
    }

    private _stop(): void {
        this._done = true;

        if (this._timer) clearInterval(this._timer);
        this._timer = null;
        this._stream?.getTracks().forEach((track) => track.stop());
        this._stream = null;

        if (this._video?.nativeElement) this._video.nativeElement.srcObject = null;
        this._canvas.width = 0;
        this._canvas.height = 0;
    }
}
