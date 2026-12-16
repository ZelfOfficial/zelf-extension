import { CommonModule } from "@angular/common";
import { ChangeDetectorRef, Component, EventEmitter, Input, OnDestroy, OnInit, Output } from "@angular/core";
import { FormBuilder, ReactiveFormsModule, UntypedFormGroup, Validators } from "@angular/forms";
import { MatButtonModule } from "@angular/material/button";
import { MatInputModule } from "@angular/material/input";
import { MatSnackBar } from "@angular/material/snack-bar";
import { RouterModule } from "@angular/router";
import { TranslocoModule, TranslocoService } from "@jsverse/transloco";
import { CopyToClipboardBase } from "app/base/copy-to-clipboard/copy-to-clipboard.base";
import { ChromeService } from "app/chrome.service";
import { SeedRevealAuthorizationService } from "app/services/seed-reveal-authorization.service";
import { spreadPinInput } from "app/utils/pin-input.util";
import { VaultService } from "app/vault.service";
import { WalletService } from "app/wallet.service";
import { previewProofSecurity, proofRequiresPassword } from "app/onboarding-stack";
import { TagModel, TagsService } from "app/tags.service";
import { ZelfIdsService } from "app/zelf-ids.service";
import { ZelfLoaderComponent } from "app/zelf-loader/zelf-loader.component";

@Component({
    imports: [CommonModule, TranslocoModule, MatInputModule, MatButtonModule, RouterModule, ReactiveFormsModule, ZelfLoaderComponent],
    selector: "mnemonic",
    styleUrls: ["./mnemonic.component.scss"],
    templateUrl: "./mnemonic.component.html",
})
export class MnemonicComponent extends CopyToClipboardBase implements OnInit, OnDestroy {
    @Input() hideCancelButton = false;
    @Output() redirect: EventEmitter<void> = new EventEmitter<void>();

    private _password: string = "";
    private _requiresBiometricsInterval: ReturnType<typeof setInterval> | null = null;

    blurMnemonic: boolean = true;
    copied: boolean = false;
    form!: UntypedFormGroup;
    passwordError: boolean = false;
    remainingAttempts: number = 0;
    showPassword: boolean = false;
    showPasswordForm: boolean = false;
    isDecrypting: boolean = false;
    words: string[] = ["apple", "banana", "cherry", "date", "elderberry", "fig", "grape", "honeydew", "kiwi", "lemon", "mango", "nectarine"];
    wallet: Partial<TagModel> = {};
    requiresBiometrics: boolean = false;
    pinDigits: string[] = ["", "", "", "", "", ""];
    showPin: boolean = false;

    constructor(
        private _changeDetectorRef: ChangeDetectorRef,
        private _formBuilder: FormBuilder,
        private _vaultService: VaultService,
        private _walletService: WalletService,
        private _tagsService: TagsService,
        private _zelfIdsService: ZelfIdsService,
        protected _chromeService: ChromeService,
        protected _translocoService: TranslocoService,
        protected _snackbar: MatSnackBar,
        private _seedReveal: SeedRevealAuthorizationService
    ) {
        super(_chromeService, _snackbar, _translocoService);

        this.remainingAttempts = this._vaultService.remainingAttempts + 1;

        this._initForm();
    }

    async ngOnInit(): Promise<void> {
        await this._chromeService.removeItem("parameters");
        await this._chromeService.removeItem("flow");

        this.wallet = (await this._walletService.getCurrentWallet()) || ({} as TagModel);

        this._setRequiresBiometricsInterval();

        await this._revealAfterFaceCheck();
    }

    ngOnDestroy(): void {
        this._clearRequiresBiometricsInterval();
    }

    get canUnlockWithPasswordOnly(): boolean {
        return !!this.wallet?.pgp?.encryptedMessage && !!this.wallet?.pgp?.privateKey && !this.requiresBiometrics;
    }

    get isPinMode(): boolean {
        const publicData = this.wallet?.publicData as { st?: string } | undefined;
        return publicData?.st === "pin";
    }

    private _clearRequiresBiometricsInterval(): void {
        if (!this._requiresBiometricsInterval) return;

        clearInterval(this._requiresBiometricsInterval as ReturnType<typeof setInterval>);
    }

    private async _decryptMessage(): Promise<any> {
        const encryptedMessage = this.wallet?.pgp?.encryptedMessage as string;
        const privateKeyArmoured = this.wallet?.pgp?.privateKey as string;
        const passphrase = this._password;

        if (!encryptedMessage || !privateKeyArmoured || passphrase === null || passphrase === undefined) return;

        return await this._vaultService.decryptMessage(encryptedMessage, privateKeyArmoured, passphrase);
    }

    private _initForm(): void {
        this.form = this._formBuilder.group({
            password: ["", { validators: [Validators.required] }],
        });
    }

    async _prepareWords(): Promise<void> {
        if (this._password === undefined || this._password === null || !this.wallet) return this.hideMnemonics();

        this.isDecrypting = true;

        try {
            let decrypted;

            try {
                decrypted = await this._decryptMessage();
            } catch (error) {
                // For password-less wallets, NO_PASSWORD_PLACEHOLDER is the actual password
                // that was sent to the backend during wallet creation, so we don't retry
                // with a different password - we just propagate the error
                throw error;
            }

            if (!decrypted) return this.hideMnemonics();

            const fromJson = JSON.parse(decrypted);

            this._password = "";
            this.blurMnemonic = false;
            this.showPasswordForm = false;
            this.words = fromJson.mnemonic.split(" ");

            this._changeDetectorRef.detectChanges();
        } catch (error) {
            this.wallet = (await this._walletService.getCurrentWallet()) as TagModel;
            this.remainingAttempts = this._vaultService.remainingAttempts;
            // Always tell the user the unlock failed instead of silently showing the placeholder words.
            this.passwordError = true;

            this.hideMnemonics();
        } finally {
            this.isDecrypting = false;
        }
    }

    /**
     * #179: back from the face check that the user started to see these words. The password or PIN typed before it is
     * still in memory, so it is used once and the words show without asking for it again.
     */
    private async _revealAfterFaceCheck(): Promise<void> {
        if (!this._seedReveal.consume(SeedRevealAuthorizationService.scopeForWallet(this.wallet))) return;

        this._password = this._vaultService.password;
        this._vaultService.password = "";

        if (!this._password || !this.wallet?.pgp?.encryptedMessage || !this.wallet?.pgp?.privateKey) {
            this._password = "";

            return;
        }

        this.showPasswordForm = true;

        await this._prepareWords();

        // It didn't open: back to the "show words" button, as on a normal visit.
        if (this.blurMnemonic) this.hidePasswordForm();
    }

    /** Leaves this screen for the face check, remembering that it was started to see the words of this wallet. */
    private _requestFaceCheck(): void {
        this._seedReveal.requestAuthorization(SeedRevealAuthorizationService.scopeForWallet(this.wallet));
        this.redirect.emit();
    }

    private _setRequiresBiometricsInterval(): void {
        if (this._requiresBiometricsInterval) this._clearRequiresBiometricsInterval();

        this._requiresBiometricsInterval = setInterval(() => {
            this._vaultService.biometricsRequired().then((result) => (this.requiresBiometrics = result));
        }, 2000);
    }

    copyToClipboard(): void {
        this._copyToClipboard(this.words.join(" "), false).then(() => {
            this.copied = true;

            setTimeout(() => {
                this.copied = false;
            }, 3000);
        });
    }

    /**
     * publicData.hasPassword can be stale (e.g. "false" on IDs whose proof needs a password),
     * so before skipping the password step we confirm against the proof itself.
     */
    private async _requiresPassword(): Promise<boolean> {
        const publicData = this.wallet?.publicData as { hasPassword?: string } | undefined;

        if (String(publicData?.hasPassword) !== "false") return true;

        const zelfProof = (this.wallet as { zelfProof?: string })?.zelfProof || "";

        if (!zelfProof) return false;

        try {
            const preview = await previewProofSecurity(
                zelfProof,
                (proof) => this._zelfIdsService.previewZelfProof({ zelfProof: proof, os: "DESKTOP" }),
                (proof) => this._tagsService.previewZelfProof({ zelfProof: proof, os: "DESKTOP" })
            );

            return proofRequiresPassword(preview?.passwordLayer, publicData?.hasPassword) !== false;
        } catch {
            return false;
        }
    }

    async handleUnhide(): Promise<void> {
        this.passwordError = false;
        // Drop any leftover secret from an earlier flow; the value for this unlock is set right below / on submit.
        this._vaultService.password = "";

        if (!(await this._requiresPassword())) {
            if (this.canUnlockWithPasswordOnly) {
                this._password = "NO_PASSWORD_PLACEHOLDER";
                this._prepareWords();
            } else {
                this._vaultService.password = "NO_PASSWORD_PLACEHOLDER";
                this._vaultService.securityType = "withoutPassword";
                this._requestFaceCheck();
            }

            return;
        }

        this.showPasswordForm = true;
        if (this.isPinMode) {
            this.pinDigits = ["", "", "", "", "", ""];
        } else {
            this._initForm();
        }
    }

    hideMnemonics(): void {
        this._password = "";
        this.blurMnemonic = true;
        this.words = ["apple", "banana", "cherry", "date", "elderberry", "fig", "grape", "honeydew", "kiwi", "lemon", "mango", "nectarine"];
    }

    hidePasswordForm(): void {
        this.form.get("password")?.patchValue("");
        this.form.reset();
        this.showPasswordForm = false;
        this.passwordError = false;
        this.pinDigits = ["", "", "", "", "", ""];
    }

    canSubmitPin(): boolean {
        return this.pinDigits.every((d) => d !== "") && this.pinDigits.length === 6;
    }

    onPinInput(event: Event, index: number): void {
        const input = event.target as HTMLInputElement;
        const digits = [...this.pinDigits];
        const inputs = Array.from(document.querySelectorAll<HTMLInputElement>(".mnemonic__pin-input"));
        const nextIndex = spreadPinInput(digits, index, input.value);

        this.pinDigits = digits;
        inputs.forEach((el, i) => (el.value = digits[i] || ""));

        if (nextIndex !== null && inputs[nextIndex]) inputs[nextIndex].focus();
    }

    onPinKeyDown(event: KeyboardEvent, index: number): void {
        const input = event.target as HTMLInputElement;

        if (event.key === "Enter") {
            if (!this.canSubmitPin()) return;

            event.preventDefault();

            this.submitPin();

            return;
        }

        if (event.key === "Backspace" && !input.value && index > 0) {
            setTimeout(() => {
                const inputs = document.querySelectorAll<HTMLInputElement>(".mnemonic__pin-input");
                if (inputs[index - 1]) {
                    inputs[index - 1].focus();
                    this.pinDigits[index - 1] = "";
                }
            }, 0);
        }
    }

    submitPin(): void {
        if (!this.canSubmitPin()) return;

        const pin = this.pinDigits.join("").trim();

        if (this.canUnlockWithPasswordOnly) {
            this._password = pin;
            this._prepareWords();
            return;
        }

        this._vaultService.password = pin;
        this._vaultService.securityType = "pin";
        this._requestFaceCheck();
    }

    trackByIndex(index: number): number {
        return index;
    }

    submitPassword(): void {
        if (this.form.invalid) return;

        if (this.canUnlockWithPasswordOnly) {
            this._password = this.form.get("password")?.value;
            this._prepareWords();

            return;
        }

        const password: string = this.form.get("password")?.value || "";

        this._vaultService.password = password;
        // Computed from the plaintext: 6 digits is a PIN, anything else a password.
        this._vaultService.securityType = /^\d{6}$/.test(password) ? "pin" : "password";

        this._requestFaceCheck();
    }

    toggleShowPassword(): void {
        this.showPassword = !this.showPassword;
    }
}
