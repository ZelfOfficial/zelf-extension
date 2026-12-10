import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, Component, Inject, OnDestroy } from "@angular/core";
import { FormsModule } from "@angular/forms";
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from "@angular/material/dialog";
import { MatSnackBar, MatSnackBarModule } from "@angular/material/snack-bar";
import { TranslocoModule, TranslocoService } from "@jsverse/transloco";

import { VaultExportService } from "app/services/vault-export.service";
import { getAppVersion } from "../../../../environments/version";
import {
    buildZotpBackup,
    ZOTP_BACKUP_MIME_TYPE,
    zotpBackupFileName,
    zotpBackupPasswordProblem,
    ZotpBackupPasswordProblem,
    ZotpBackupToken,
} from "../zotp-backup.util";

export interface ZotpBackupExportData {
    tokens: ZotpBackupToken[];
    /** 2FA accounts that could not be opened and are not in the file. */
    leftOut: number;
}

/** "2.1.85" → 2001085: 2FAS reads appVersionCode as a number. */
export function zotpBackupVersionCode(version: string): number {
    const [major = 0, minor = 0, patch = 0] = version.split(".").map((part) => parseInt(part, 10) || 0);

    return major * 1_000_000 + minor * 1_000 + patch;
}

/**
 * "Exportar" (#190, Android ZotpExportBackupScreen): the open 2FA codes in a .2fas file (2FAS schema
 * v4) that Zelf and 2FAS import, with an optional password. The browser has no share sheet, so the
 * only action is "Guardar" (download).
 */
@Component({
    imports: [CommonModule, FormsModule, MatDialogModule, MatSnackBarModule, TranslocoModule],
    selector: "zotp-backup-export",
    styleUrls: ["./zotp-backup-export.component.scss"],
    templateUrl: "./zotp-backup-export.component.html",
})
export class ZotpBackupExportComponent implements OnDestroy {
    readonly fileName = zotpBackupFileName(new Date());

    usePassword = false;
    password = "";
    confirmation = "";
    passwordVisible = false;
    busy = false;

    private _tokens: ZotpBackupToken[];

    constructor(
        @Inject(MAT_DIALOG_DATA) public data: ZotpBackupExportData,
        private _changeDetectorRef: ChangeDetectorRef,
        private _dialogRef: MatDialogRef<ZotpBackupExportComponent>,
        private _snackBar: MatSnackBar,
        private _translocoService: TranslocoService,
        private _vaultExportService: VaultExportService
    ) {
        this._tokens = [...(data?.tokens ?? [])];
    }

    ngOnDestroy(): void {
        this._clear();
    }

    get count(): number {
        return this._tokens.length;
    }

    get leftOut(): number {
        return this.data?.leftOut ?? 0;
    }

    /** Shown once the user typed in the field, not on an empty form. */
    get passwordProblem(): ZotpBackupPasswordProblem | null {
        return this.usePassword ? zotpBackupPasswordProblem(this.password, this.confirmation) : null;
    }

    get showTooShort(): boolean {
        return this.passwordProblem === "too-short" && this.password.length > 0;
    }

    get showMismatch(): boolean {
        return this.passwordProblem === "mismatch" && this.confirmation.length > 0;
    }

    get canSave(): boolean {
        return this.count > 0 && !this.busy && this.passwordProblem === null;
    }

    toggleUsePassword(): void {
        if (this.busy) return;

        this.usePassword = !this.usePassword;

        if (!this.usePassword) {
            this.password = "";
            this.confirmation = "";
        }
    }

    togglePasswordVisibility(): void {
        this.passwordVisible = !this.passwordVisible;
    }

    async onSave(): Promise<void> {
        if (!this.canSave) return;

        this.busy = true;
        this._changeDetectorRef.detectChanges();

        try {
            const version = getAppVersion();
            const content = await buildZotpBackup(this._tokens, {
                updatedAt: Date.now(),
                appVersionCode: zotpBackupVersionCode(version),
                appVersionName: version,
                password: this.usePassword ? this.password : null,
            });

            this._vaultExportService.downloadFile(content, this.fileName, ZOTP_BACKUP_MIME_TYPE);
            this._notify("zotp.transfer.export_saved");
            this._dialogRef.close(true);
        } catch (error) {
            console.error("[zotp-export] backup failed:", (error as { name?: string })?.name);
            this._notify("zotp.transfer.export_failed");
        } finally {
            this.busy = false;
            this._changeDetectorRef.detectChanges();
        }
    }

    onClose(): void {
        if (this.busy) return;

        this._dialogRef.close(false);
    }

    private _notify(key: string): void {
        this._snackBar.open(this._translocoService.translate(key), this._translocoService.translate("common.close"), { duration: 4000 });
    }

    private _clear(): void {
        this._tokens = [];
        this.password = "";
        this.confirmation = "";
    }
}
