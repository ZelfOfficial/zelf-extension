import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, Component, Inject, OnInit } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { MatBottomSheet } from "@angular/material/bottom-sheet";
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from "@angular/material/dialog";
import { TranslocoModule, TranslocoService } from "@jsverse/transloco";
import { HttpWrapperService } from "../../../http-wrapper.service";
import { ErrorService } from "../../../services/error.service";
import {
    DecryptBatchProgress,
    ExportFormat,
    ExportFormatOption,
    ExportableCredential,
    PASSWORD_EXPORT_GROUP_SIZE,
    PLAN_ITEM_LOCKED,
    VaultExportService,
} from "../../../services/vault-export.service";
import { BiometricsBottomSheetComponent, BiometricsBottomSheetData } from "../biometrics-bottom-sheet/biometrics-bottom-sheet.component";

export interface ExportKeyModalData {
    mode: "single" | "vault";
    title?: string;
    items: any[];
    alreadyDecrypted?: ExportableCredential[];
    hasMasterPassword?: boolean;
}

@Component({
    standalone: true,
    selector: "export-key-modal",
    imports: [CommonModule, FormsModule, MatDialogModule, TranslocoModule],
    templateUrl: "./export-key-modal.component.html",
    styleUrls: ["./export-key-modal.component.scss"],
})
export class ExportKeyModalComponent implements OnInit {
    mode: "single" | "vault" = "vault";
    items: any[] = [];
    hasMasterPassword: boolean = false;
    masterPassword: string = "";

    // States: 'locked' | 'decrypting' | 'ready'
    state: "locked" | "decrypting" | "ready" = "locked";

    // Progress
    progressText: string = "";
    progressPercent: number = 0;

    // Decrypted credentials
    decryptedCredentials: ExportableCredential[] = [];
    failedCount: number = 0;
    /** Rows past the plan cap: not exported. */
    lockedCount: number = 0;
    /** Rows left out when the user exports before verifying the remaining groups. */
    skippedCount: number = 0;

    /**
     * Next item to decrypt. One face capture opens one group of PASSWORD_EXPORT_GROUP_SIZE items,
     * so a longer export asks for the face again for each group.
     */
    nextIndex: number = 0;
    readonly groupSize = PASSWORD_EXPORT_GROUP_SIZE;
    /** Translated reason when the last group could not be opened. */
    groupError: string = "";

    /** Master password encrypted for the API, kept only until the export finishes or the modal closes. */
    private _sealedMasterPassword: string = "";

    // Selected format
    selectedFormat: ExportFormat = "lastpass";
    formats: ExportFormatOption[] = [];

    // Formatted preview
    previewContent: string = "";
    copied: boolean = false;

    constructor(
        @Inject(MAT_DIALOG_DATA) public data: ExportKeyModalData,
        public dialogRef: MatDialogRef<ExportKeyModalComponent>,
        private _bottomSheet: MatBottomSheet,
        private _changeDetectorRef: ChangeDetectorRef,
        private _httpWrapperService: HttpWrapperService,
        private _errorService: ErrorService,
        private _translocoService: TranslocoService,
        private _vaultExportService: VaultExportService
    ) {
        this.mode = data.mode || "vault";
        this.items = data.items || [];
        this.hasMasterPassword = !!data.hasMasterPassword;
        this.formats = this._vaultExportService.formatOptions;
    }

    ngOnInit(): void {
        if (this.data.alreadyDecrypted && this.data.alreadyDecrypted.length > 0) {
            this.decryptedCredentials = this.data.alreadyDecrypted;
            this.state = "ready";
            this._updatePreview();
        } else if (this.items.length === 0) {
            this.state = "ready";
        }
    }

    /** The master password field is shown until it has been typed for this export. */
    get needsMasterPassword(): boolean {
        return this.hasMasterPassword && !this._sealedMasterPassword;
    }

    /** True when the export needs more than one face capture. */
    get isGrouped(): boolean {
        return this.items.length > this.groupSize;
    }

    /** True after the first group, while more groups are left. */
    get isFollowUpGroup(): boolean {
        return this.nextIndex > 0 && this.nextIndex < this.items.length;
    }

    get groupFrom(): number {
        return this.nextIndex + 1;
    }

    get groupTo(): number {
        return Math.min(this.nextIndex + this.groupSize, this.items.length);
    }

    get selectedFormatOption(): ExportFormatOption {
        return this.formats.find((f) => f.id === this.selectedFormat) || this.formats[0];
    }

    onFormatChange(format: ExportFormat): void {
        this.selectedFormat = format;
        this._updatePreview();
    }

    private _updatePreview(): void {
        if (this.decryptedCredentials.length === 0) {
            this.previewContent = "";
            return;
        }

        const fullExport = this._vaultExportService.exportToString(
            this.selectedFormat,
            this.decryptedCredentials
        );
        // Show first 15 lines in preview
        const lines = fullExport.split(/\r?\n/);
        if (lines.length > 15) {
            this.previewContent = lines.slice(0, 15).join("\n") + `\n... ${this._translocoService.translate("zelf_keys.vault.export_more_lines", { count: lines.length - 15 })}`;
        } else {
            this.previewContent = fullExport;
        }
        this._changeDetectorRef.detectChanges();
    }

    /**
     * Asks for one face capture for the next group of passwords. The server accepts a capture for a
     * single request, so each group needs its own.
     */
    async onStartUnlock(): Promise<void> {
        if (this.needsMasterPassword && !this.masterPassword.trim()) {
            return;
        }

        if (this.needsMasterPassword) {
            this._sealedMasterPassword = await this._httpWrapperService.encryptMessage(this.masterPassword.trim());
        }
        this.masterPassword = "";

        const groupCount = this.groupTo - this.nextIndex;
        const data: BiometricsBottomSheetData = {
            itemData: {
                title: this._translocoService.translate("zelf_keys.vault.export_title"),
                instructions: this._translocoService.translate("zelf_keys.vault.export_face_instructions"),
                subtitle: `${groupCount} ${this._translocoService.translate("zelf_keys.vault.stat_passwords")}`,
            },
            itemType: "password",
            mode: "capture",
        };

        const bottomSheetRef = this._bottomSheet.open(BiometricsBottomSheetComponent, {
            data,
            backdropClass: "zelf-backdrop",
            panelClass: "zelf-bottom-sheet-biometrics",
        });

        bottomSheetRef.afterDismissed().subscribe(async (result) => {
            if (!result?.faceBase64) {
                return;
            }

            await this._runDecryptionGroup(result.faceBase64);
        });
    }

    /** Leaves the groups not verified yet out of the file and shows what is ready. */
    onExportReady(): void {
        if (this.decryptedCredentials.length === 0) return;

        this.skippedCount = this.items.length - this.nextIndex;
        this.nextIndex = this.items.length;
        this._finish();
    }

    private async _runDecryptionGroup(faceBase64: string): Promise<void> {
        this.state = "decrypting";
        this.groupError = "";
        this.progressPercent = Math.round((this.nextIndex / Math.max(1, this.items.length)) * 100);
        this.progressText = this._translocoService.translate("zelf_keys.vault.export_progress_start");
        this._changeDetectorRef.detectChanges();

        try {
            const result = await this._vaultExportService.decryptPasswordGroup(
                this.items.slice(this.nextIndex),
                faceBase64,
                this._sealedMasterPassword,
                (progress: DecryptBatchProgress) => {
                    this.progressPercent = Math.round((progress.current / progress.total) * 100);
                    this.progressText = this._translocoService.translate("zelf_keys.vault.export_progress", {
                        current: progress.current,
                        total: progress.total,
                        title: progress.title,
                    });
                    this._changeDetectorRef.detectChanges();
                },
                { offset: this.nextIndex, total: this.items.length }
            );

            const locked = result.failed.filter((row) => row.error === PLAN_ITEM_LOCKED).length;

            this.decryptedCredentials = [...this.decryptedCredentials, ...result.succeeded];
            this.lockedCount += locked;
            this.failedCount += result.failed.length - locked;
            this.nextIndex = Math.min(this.items.length, this.nextIndex + Math.max(1, result.processed));

            if (this.nextIndex >= this.items.length) {
                this._finish();
            } else {
                this.state = "locked";
            }
        } catch (err: any) {
            console.error("Export group decryption failed:", err?.status || err?.name || "error");
            // The password may be the reason: ask for it again with the next face.
            this._sealedMasterPassword = "";
            this.groupError = this._translateGroupError(err);
            this.state = "locked";
        } finally {
            this.masterPassword = "";
            this._changeDetectorRef.detectChanges();
        }
    }

    private _finish(): void {
        this._sealedMasterPassword = "";
        this.state = "ready";
        this._updatePreview();
    }

    /** Wrong password, face mismatch or liveness: same messages as the rest of Zelf Keys. */
    private _translateGroupError(error: unknown): string {
        const fallback = this._translocoService.translate("zelf_keys.vault.export_face_failed");
        const key = this._errorService.resolveErrorKey(error);

        if (!key || key === "unknown_error") return fallback;
        if (this._errorService.isLivenessError(key)) return this._translocoService.translate("errors.liveness_failed_help");

        const formatted = `errors.${key}`;
        const translated = this._translocoService.translate(formatted);

        return translated !== formatted ? translated : fallback;
    }

    onDownload(): void {
        if (this.decryptedCredentials.length === 0) return;

        const opt = this.selectedFormatOption;
        const dateStr = new Date().toISOString().slice(0, 10);
        const filename = `zelfkeys-export-${this.selectedFormat}-${dateStr}.${opt.extension}`;
        const content = this._vaultExportService.exportToString(this.selectedFormat, this.decryptedCredentials);

        this._vaultExportService.downloadFile(content, filename, opt.mimeType);
    }

    async onCopy(): Promise<void> {
        if (this.decryptedCredentials.length === 0) return;

        const content = this._vaultExportService.exportToString(this.selectedFormat, this.decryptedCredentials);
        const ok = await this._vaultExportService.copyToClipboard(content);
        if (ok) {
            this.copied = true;
            this._changeDetectorRef.detectChanges();
            setTimeout(() => {
                this.copied = false;
                this._changeDetectorRef.detectChanges();
            }, 2500);
        }
    }

    onClose(): void {
        this._sealedMasterPassword = "";
        this.masterPassword = "";
        this.dialogRef.close();
    }
}
