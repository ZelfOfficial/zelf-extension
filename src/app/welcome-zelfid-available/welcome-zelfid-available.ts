import { CommonModule } from "@angular/common";
import { Component, OnDestroy, OnInit } from "@angular/core";
import { FormBuilder, ReactiveFormsModule, UntypedFormGroup, Validators } from "@angular/forms";
import { MatButtonModule } from "@angular/material/button";
import { MatProgressSpinnerModule } from "@angular/material/progress-spinner";
import { ActivatedRoute, Router, RouterModule } from "@angular/router";
import { TranslocoModule } from "@jsverse/transloco";
import { CaptchaService } from "app/captcha.service";
import { ChromeService } from "app/chrome.service";
import { DiscountType } from "app/pipes/discount.pipe";
import { ZelfNamePipe } from "app/pipes/zelf-name.pipe";
import { TagModel } from "app/tags.service";
import { WelcomeAvailableContentComponent } from "app/welcome-available/welcome-available-content.component";
import { ZelfIdSearchResponse, ZelfIdsService } from "app/zelf-ids.service";
import { resolveZelfIdPlanCatalog, ZelfIdPlanCatalog } from "app/zelf-ids/plan-pricing";
import { ReferralCapacityService } from "app/referral-capacity.service";

@Component({
    imports: [
        CommonModule,
        MatButtonModule,
        MatProgressSpinnerModule,
        ReactiveFormsModule,
        RouterModule,
        TranslocoModule,
        WelcomeAvailableContentComponent,
        ZelfNamePipe,
    ],
    selector: "welcome-zelfid-available",
    styleUrls: ["./welcome-zelfid-available.scss"],
    templateUrl: "./welcome-zelfid-available.html",
})
export class WelcomeZelfidAvailableComponent implements OnInit, OnDestroy {
    private _invalidTimeout!: ReturnType<typeof setTimeout>;

    discount: number = 0;
    discountType: DiscountType = "";
    form!: UntypedFormGroup;
    loading: boolean = false;
    loadingReferral: boolean = false;
    invalidReferral: boolean = false;
    referralLimitReached: boolean = false;
    private _blockedReferralValue: string = "";
    tagName: string = "";
    domain: string = "";
    tagModel: TagModel | null = null;
    tagResponse: ZelfIdSearchResponse | null = null;
    referralTagModel: TagModel | null = null;
    catalog: ZelfIdPlanCatalog | null = null;

    constructor(
        private _activatedRoute: ActivatedRoute,
        private _captchaService: CaptchaService,
        private _chromeService: ChromeService,
        private _formBuilder: FormBuilder,
        private _router: Router,
        private _zelfIdsService: ZelfIdsService,
        private _referralCapacity: ReferralCapacityService
    ) {
        this._initForm();
    }

    async ngOnInit(): Promise<void> {
        // Load tag data from localStorage (saved from search)
        this.tagName = await this._zelfIdsService.getNewTagName();
        this.domain = await this._zelfIdsService.getDomain();
        this.tagModel = await this._zelfIdsService.getTagNameObject();
        this.tagResponse = await this._zelfIdsService.getTagResponse();
        this.catalog = resolveZelfIdPlanCatalog(this.tagResponse, this.tagName);
    }

    get freeTermYears(): number {
        return this.catalog?.freeTermYears || 0;
    }

    ngOnDestroy(): void {
        clearTimeout(this._invalidTimeout);
    }

    private _initForm(): void {
        this.form = this._formBuilder.group({
            referralName: ["", Validators.maxLength(32)],
            termsAndConditions: [false, Validators.requiredTrue],
        });
    }

    private _setReferralLimitReached(value: string): void {
        this.referralLimitReached = true;
        this.invalidReferral = false;
        this.referralTagModel = null;
        this._blockedReferralValue = String(value || "").trim().toLowerCase();
    }

    private _setInvalidReferral(): void {
        this.invalidReferral = true;
        this.referralLimitReached = false;
        this.referralTagModel = null; // Clear referral model when invalid

        this._invalidTimeout = setTimeout(() => {
            this.invalidReferral = false;
        }, 5000);
    }

    clearInvalidReferral(): void {
        clearTimeout(this._invalidTimeout);

        this.invalidReferral = false;
        this.referralTagModel = null; // Clear referral model when manually cleared
    }


    async goToImport(): Promise<void> {
        if (this.referralLimitReached) return;

        await this._zelfIdsService.setFlow("import");

        this._router.navigate(["../import"], { relativeTo: this._activatedRoute });
    }

    /** #42: link the wallet of a Zelf ID QR (e.g. an expired one) to this free name. */
    async goToImportQr(): Promise<void> {
        if (this.referralLimitReached) return;

        this._router.navigate(["../import-qr"], { relativeTo: this._activatedRoute });
    }

    async goToSecurity(): Promise<void> {
        if (this.referralLimitReached) return;

        await this._zelfIdsService.setFlow("create");

        this._router.navigate(["/security-zelfid"]);
    }

    sanitizeZelfName(): void {
        this.clearInvalidReferral();

        const referralNameCtrl = this.form.get("referralName");

        if (!referralNameCtrl) return;

        const sanitizedValue = referralNameCtrl.value
            .replace(/[^a-zA-Z0-9.-]|^[^a-zA-Z]+/g, "")
            .toLowerCase()
            .trim();

        referralNameCtrl.patchValue(sanitizedValue, { emitEvent: false });

        if (this.referralLimitReached && sanitizedValue !== this._blockedReferralValue) {
            this.referralLimitReached = false;
        }

        if (!sanitizedValue) referralNameCtrl.markAsPristine();
    }

    async searchZelfName(event: any): Promise<any> {
        const referralNameCtrl = this.form.get("referralName");

        if (!referralNameCtrl) return;

        if (!referralNameCtrl.value || referralNameCtrl.invalid) {
            this.form.patchValue({ zelfName: "" });
            this.form.markAsPristine();
        }

        if (this.loading || this.loadingReferral || !referralNameCtrl?.dirty || !referralNameCtrl?.value) return;

        event.preventDefault();

        this.loadingReferral = true;

        // Parse domain from referral tag name (if included) or use current domain
        const referralTagNameInput = referralNameCtrl.value.toLowerCase().trim();

        // If input contains a dot, parse it; otherwise use current domain
        let referralDomain: string;
        let referralTagName: string;

        if (referralTagNameInput.includes(".")) {
            // User provided domain in the tag name (e.g., "alice.zelf")
            const parsedReferral = this._zelfIdsService.parseTagName(referralTagNameInput);
            referralDomain = parsedReferral.domain;
            referralTagName = parsedReferral.name;
        } else {
            // No domain provided, use the current domain context
            referralDomain = this.tagModel?.publicData?.domain || "zelf";
            referralTagName = referralTagNameInput;
        }

        let captchaToken = "";

        if (!this._chromeService.isExtension) {
            try {
                const captchaKey = referralNameCtrl.value.replace(".", "_");

                captchaToken = await this._captchaService.executeRecaptcha(captchaKey);
            } catch (error) {
                console.error("reCAPTCHA failed:", error);
            }
        }

        this._zelfIdsService
            .searchTag({
                tagName: referralTagName,
                domain: referralDomain,
                captchaToken: captchaToken,
            })
            .then(async (response) => {
                // If tag is available (not found), it's invalid as referral
                if (response?.data.available) {
                    this.form.patchValue({ referralName: "" });
                    this.form.markAsPristine();

                    this.loadingReferral = false;
                    this.referralTagModel = null;
                    this._setInvalidReferral();

                    return;
                }

                this.form.markAsPristine();

                // Create TagModel from the found referral tag
                const referralTagModel = this._zelfIdsService.createTagModelFromSearchResponse(response.data);

                if (!referralTagModel) {
                    this.referralTagModel = null;
                    this._setInvalidReferral();
                    this.loadingReferral = false;
                    return;
                }

                const decision = await this._referralCapacity.linkDecision(referralTagName, referralDomain);

                if (decision !== "accepted") {
                    await this._zelfIdsService.setReferral("");
                    this.referralTagModel = null;
                    this.loadingReferral = false;

                    if (decision === "limit_reached") {
                        this._setReferralLimitReached(referralNameCtrl.value);
                        return;
                    }

                    this._setInvalidReferral();
                    return;
                }

                this.referralLimitReached = false;
                this.referralTagModel = referralTagModel;
                const storedName = referralTagModel.publicData.tagName || referralTagModel.name;
                this._zelfIdsService.setReferral(storedName);

                this.loadingReferral = false;
            })
            .catch((exception) => {
                console.error({ exception });

                this.form.patchValue({ referralName: "" });
                this.form.markAsPristine();

                this.loadingReferral = false;
                this.referralTagModel = null;
                this._setInvalidReferral();
            });
    }
}
