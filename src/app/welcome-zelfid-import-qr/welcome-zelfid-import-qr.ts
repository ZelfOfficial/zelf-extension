import { CommonModule, Location } from "@angular/common";
import { Component, OnInit } from "@angular/core";
import { MatButtonModule } from "@angular/material/button";
import { MatProgressSpinnerModule } from "@angular/material/progress-spinner";
import { Router } from "@angular/router";
import { TranslocoModule, TranslocoService } from "@jsverse/transloco";

import { TagModel } from "app/tags.service";
import { ZelfIdsService } from "app/zelf-ids.service";
import { WelcomeErrorComponent } from "../welcome-error/welcome-error.component";
import { decodeZelfProofFromImage, ImportQrRoute, resolveImportQrRoute } from "./import-qr.util";

type ImportQrStep = "upload" | "loading" | "confirm" | "existing";

/**
 * #42: the name the person chose is free, and they still have the QR of a Zelf ID they had before
 * (for example one that expired). The QR's wallet is linked to the new name with lease-recovery,
 * the same backend flow as Find › Import existing Zelf ID QR › new name.
 */
@Component({
    imports: [CommonModule, MatButtonModule, MatProgressSpinnerModule, TranslocoModule, WelcomeErrorComponent],
    selector: "welcome-zelfid-import-qr",
    styleUrls: ["./welcome-zelfid-import-qr.scss"],
    templateUrl: "./welcome-zelfid-import-qr.html",
})
export class WelcomeZelfidImportQrComponent implements OnInit {
    static readonly MAX_FILE_BYTES = 5 * 1024 * 1024;

    step: ImportQrStep = "upload";
    route: ImportQrRoute = "link";

    newTagName: string = "";
    domain: string = "zelf";

    oldTagName: string = "";
    oldDomain: string = "zelf";
    oldTag: TagModel | null = null;
    zelfProof: string = "";

    imageDataUrl: string = "";
    errorTitle: string = "";
    errorMessage: string = "";

    constructor(
        private _location: Location,
        private _router: Router,
        private _translocoService: TranslocoService,
        private _zelfIdsService: ZelfIdsService
    ) {}

    async ngOnInit(): Promise<void> {
        this.newTagName = await this._zelfIdsService.getNewTagName();
        this.domain = (await this._zelfIdsService.getDomain()) || "zelf";

        if (!this.newTagName) {
            this._router.navigate(["/welcome-zelfid/claim"]);
        }
    }

    get newFullName(): string {
        return `${this.newTagName}.${this.domain}`;
    }

    get oldFullName(): string {
        return this.oldTagName ? `${this.oldTagName}.${this.oldDomain}` : "";
    }

    goBack(): void {
        if (this.step === "confirm" || this.step === "existing") {
            this.reset();
            return;
        }

        this._location.back();
    }

    reset(): void {
        this.step = "upload";
        this.route = "link";
        this.oldTagName = "";
        this.oldDomain = "zelf";
        this.oldTag = null;
        this.zelfProof = "";
        this.imageDataUrl = "";
        this.errorTitle = "";
        this.errorMessage = "";
    }

    fileBrowseHandler(event: Event): void {
        const input = event.target as HTMLInputElement;
        const file = input?.files?.[0];

        if (input) input.value = "";

        if (!file) return;

        if (!/^image\/(png|jpe?g)$/i.test(file.type) || file.size > WelcomeZelfidImportQrComponent.MAX_FILE_BYTES) {
            this._showInvalid();
            return;
        }

        const reader = new FileReader();

        reader.onload = () => {
            if (typeof reader.result === "string") void this.processImage(reader.result);
        };

        reader.onerror = () => this._showInvalid();

        reader.readAsDataURL(file);
    }

    async processImage(dataUrl: string): Promise<void> {
        this.step = "loading";
        this.imageDataUrl = dataUrl;

        try {
            let zelfProof = await this.decodeImage(dataUrl);
            let previewData: any = null;

            if (zelfProof) {
                const response = await this._zelfIdsService.previewZelfProof({ zelfProof, os: "DESKTOP" });
                previewData = response?.data;
            } else {
                const response = await this._zelfIdsService.previewZelfIdQr({ zelfProofQRCode: dataUrl, os: "DESKTOP" });
                previewData = response?.data;
                zelfProof = previewData?.zelfProof || "";
            }

            if (!previewData?.preview?.publicData || !zelfProof) {
                this._showInvalid();
                return;
            }

            await this._resolvePreview(previewData, zelfProof);
        } catch (error) {
            console.error(error);
            this._showInvalid();
        }
    }

    /** Link the QR's wallet to the chosen name: unlock the old proof (password step), then face → lease-recovery. */
    async linkToNewName(): Promise<void> {
        if (this.step !== "confirm" || !this.oldTag || !this.zelfProof) return;

        await this._persistOldRecord();

        await this._zelfIdsService.setNewTagName(this.newTagName);
        await this._zelfIdsService.setDomain(this.domain);
        await this._zelfIdsService.setFlow("recover");

        this._router.navigate(["/security-zelfid/password"], { queryParams: { return: "/welcome-zelfid/import-qr" } });
    }

    /** The QR's own Zelf ID is still on record for this wallet: sign in to it, or renew it. */
    async openExisting(): Promise<void> {
        if (this.step !== "existing" || !this.oldTag) return;

        await this._persistOldRecord();
        await this._zelfIdsService.setDomain(this.oldDomain);

        if (this.route === "grace") {
            this._router.navigate(["/welcome-zelfid/grace"]);
            return;
        }

        await this._zelfIdsService.setFlow("unlock");
        this._router.navigate(["/welcome-zelfid/registered"]);
    }

    /** Reads the QR locally; empty when it can't (then the backend reads the image). */
    decodeImage(dataUrl: string): Promise<string> {
        return decodeZelfProofFromImage(dataUrl);
    }

    clearError(): void {
        this.reset();
    }

    private async _resolvePreview(previewData: any, zelfProof: string): Promise<void> {
        const preview = previewData.preview;
        const publicData = preview.publicData || {};

        const oldTagName = String(previewData.tagName || publicData.tagName || publicData.zelfName || "")
            .split(".")[0]
            .toLowerCase();
        const oldDomain = String(previewData.domain || publicData.domain || this.domain || "zelf").toLowerCase();

        const current = oldTagName ? await this._searchCurrentRecord(oldTagName, oldDomain) : null;
        const route = resolveImportQrRoute(publicData.ethAddress || "", current);

        const tagObject = route === "link" || !current ? preview : current;

        this.oldTag =
            this._zelfIdsService.createTagModelFromSearchResponse({
                ipfs: [],
                arweave: [],
                available: false,
                tagName: oldTagName,
                domain: oldDomain,
                tagObject,
                preview,
            } as any) || new TagModel(tagObject);

        this.oldTagName = oldTagName;
        this.oldDomain = oldDomain;
        this.zelfProof = zelfProof;
        this.route = route;
        this.step = route === "link" ? "confirm" : "existing";
    }

    /** Current record for the QR's name. Null when the name is free again or the search fails (the backend checks again). */
    private async _searchCurrentRecord(tagName: string, domain: string): Promise<TagModel | null> {
        try {
            const response = await this._zelfIdsService.searchTag({ tagName, domain, os: "DESKTOP" });

            if (!response?.data || response.data.available) return null;

            return this._zelfIdsService.createTagModelFromSearchResponse(response.data) || new TagModel(response.data.tagObject);
        } catch (error) {
            console.error(error);
            return null;
        }
    }

    private async _persistOldRecord(): Promise<void> {
        if (!this.oldTag) return;

        await this._zelfIdsService.setTagName(this.oldTagName);
        await this._zelfIdsService.setTagNameObject(this.oldTag);
        await this._zelfIdsService.setZelfProof(this.zelfProof);
        await this._zelfIdsService.setTagResponse({
            ipfs: [],
            arweave: [],
            available: false,
            tagName: this.oldTagName,
            domain: this.oldDomain,
            tagObject: this.oldTag,
        } as any);
    }

    private _showInvalid(): void {
        this.step = "upload";
        this.errorTitle = this._translocoService.translate("errors.incorrect_zelf_proof_title");
        this.errorMessage = this._translocoService.translate("errors.incorrect_zelf_proof_message");
    }
}
