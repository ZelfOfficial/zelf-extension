import { CommonModule } from "@angular/common";
import { Component, OnInit } from "@angular/core";
import { FormBuilder, ReactiveFormsModule, UntypedFormGroup, Validators } from "@angular/forms";
import { MatButtonModule } from "@angular/material/button";
import { MatSnackBar } from "@angular/material/snack-bar";
import { Router, RouterModule } from "@angular/router";
import { TranslocoModule, TranslocoService } from "@jsverse/transloco";
import * as bip39 from "bip39";
import { bareOnboardingName, seedImportNamePath, seedImportNextPath } from "app/core/utils/seed-import-name.util";
import { findSeedZelfId, SeedZelfIdMatch, seedMatchRoute } from "app/core/utils/seed-zelfid-lookup.util";
import { seedTakenOnboardingRecord } from "app/onboarding-stack";
import { TagsService } from "app/tags.service";
import { VaultService } from "app/vault.service";
import { WelcomeErrorComponent } from "app/welcome-error/welcome-error.component";
import { ZelfIdsService } from "app/zelf-ids.service";

/** Valid BIP-39 mnemonic word counts */
const VALID_MNEMONIC_LENGTHS = [12, 15, 18, 21, 24] as const;

@Component({
    imports: [CommonModule, ReactiveFormsModule, MatButtonModule, TranslocoModule, WelcomeErrorComponent, RouterModule],
    selector: "welcome-zelfid-find-import-mnemonic",
    styleUrls: ["./welcome-zelfid-find-import-mnemonic.scss"],
    templateUrl: "./welcome-zelfid-find-import-mnemonic.html",
})
export class WelcomeZelfidFindImportMnemonicComponent implements OnInit {
    errorMessage: string = "";
    errorTitle: string = "";
    loading: boolean = false;
    /** Looking up the Zelf ID that already uses this seed (#179). */
    lookingUp = false;
    /** Zelf ID found for this seed. The form gives way to "Open it" / "Use another name". */
    seedMatch: SeedZelfIdMatch | null = null;
    mnemonicCount: (typeof VALID_MNEMONIC_LENGTHS)[number] = 12;
    readonly validMnemonicLengths = VALID_MNEMONIC_LENGTHS;
    mnemonicCountForm!: UntypedFormGroup;
    mnemonicForm!: UntypedFormGroup;
    showWords: boolean = false;

    constructor(
        private _formBuilder: FormBuilder,
        private _router: Router,
        private _snackbar: MatSnackBar,
        private _translocoService: TranslocoService,
        private _vaultService: VaultService,
        private _zelfIdsService: ZelfIdsService,
        private _tagsService: TagsService
    ) {}

    async ngOnInit(): Promise<void> {
        this._initForm();

        this.loading = false;
    }

    private _initForm(): void {
        this.mnemonicCountForm = this._formBuilder.group({
            mnemonicCount: [this.mnemonicCount],
        });

        this.mnemonicCountForm.get("mnemonicCount")!.valueChanges.subscribe((value) => {
            this.mnemonicCount = value;

            this._initWordsForm();
        });

        this._initWordsForm();
    }

    private _initWordsForm(): void {
        const inputMap = {} as any;

        for (let i = 0; i < this.mnemonicCount; i++) {
            inputMap[`word${i + 1}`] = ["", [Validators.required, Validators.minLength(1), Validators.pattern(/^[a-zA-Z]+$/)]];
        }

        this.mnemonicForm = this._formBuilder.group(inputMap);
    }

    formControlKeys(form: UntypedFormGroup): string[] {
        return Object.keys(form.controls);
    }

    isWordInvalid(key: string): boolean {
        const value = this.mnemonicForm.get(key)?.value?.trim();
        if (!value) return false;
        return !bip39.wordlists.english.includes(value.toLowerCase());
    }

    get hasInvalidWords(): boolean {
        return this.formControlKeys(this.mnemonicForm).some((key) => this.isWordInvalid(key));
    }

    async setMnemonics(): Promise<void> {
        if (this.mnemonicCountForm.invalid || this.mnemonicForm.invalid) return;

        const words = this.formControlKeys(this.mnemonicForm)
            .map((key) => this.mnemonicForm.get(key)?.value)
            .join(" ")
            .trim();

        if (!bip39.validateMnemonic(words)) {
            this._snackbar.open(this._translocoService.translate("errors.invalid_mnemonic"), this._translocoService.translate("common.close"), {
                duration: 5000,
                panelClass: "zelf-snackbar",
                verticalPosition: "top",
            });
            return;
        }

        this._vaultService.mnemonic = words;

        const given = bareOnboardingName(await this._zelfIdsService.getGivenTagName());

        // No name chosen yet: the user may have forgotten it, so look for the Zelf ID of this seed.
        if (!given) {
            this.lookingUp = true;

            try {
                this.seedMatch = await findSeedZelfId(words, this._zelfIdsService);
            } finally {
                this.lookingUp = false;
            }

            if (this.seedMatch) return;
        }

        if (given) {
            await this._zelfIdsService.setNewTagName(given);
            await this._zelfIdsService.setFlow("import");
        }

        await this._router.navigate([seedImportNextPath("zelfid", given)]);
    }

    /** Opens the Zelf ID found for this seed: its own unlock flow, with face (and its password if it has one). */
    async openSeedMatch(): Promise<void> {
        const match = this.seedMatch;

        if (!match || this.loading) return;

        this.loading = true;

        try {
            const service = match.isV4 ? this._zelfIdsService : this._tagsService;

            if (!(await seedTakenOnboardingRecord(service, match.data))) {
                await this.useAnotherName();

                return;
            }

            // The seed is not imported on this path; do not keep it in memory.
            this._vaultService.mnemonic = "";

            await this._router.navigate(seedMatchRoute(match));
        } finally {
            this.loading = false;
        }
    }

    /** Imports the seed under a new name, as before #179. Nothing from the match was stored. */
    async useAnotherName(): Promise<void> {
        this.seedMatch = null;

        await this._router.navigate([seedImportNamePath("zelfid")]);
    }

    toggleShowWords(): void {
        this.showWords = !this.showWords;
    }

    async onPaste(event: ClipboardEvent): Promise<void> {
        event.preventDefault();

        const query = event.clipboardData?.getData("text");

        if (!query || typeof query !== "string" || !query?.trim()) return;

        const mnemonicCountControl = this.mnemonicCountForm.get("mnemonicCount");

        if (!mnemonicCountControl) return;

        const trimmed = query.trim().replace(/\s+/g, " ");
        const words = trimmed.split(" ");

        if (!(VALID_MNEMONIC_LENGTHS as readonly number[]).includes(words.length)) {
            this._snackbar.open(this._translocoService.translate("errors.invalid_mnemonic"), this._translocoService.translate("common.close"), {
                duration: 5000,
                panelClass: "zelf-snackbar",
                verticalPosition: "top",
            });
            return;
        }

        if (!bip39.validateMnemonic(trimmed)) {
            this._snackbar.open(this._translocoService.translate("errors.invalid_mnemonic"), this._translocoService.translate("common.close"), {
                duration: 5000,
                panelClass: "zelf-snackbar",
                verticalPosition: "top",
            });
            return;
        }

        const formerValue = mnemonicCountControl.value;
        mnemonicCountControl.patchValue(words.length);

        if (formerValue !== words.length) this._initWordsForm();

        words.forEach((word, index) => {
            this.mnemonicForm.get(`word${index + 1}`)!.setValue(word);
        });
    }
}
