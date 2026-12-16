import { ValidityYearsPipe } from "app/pipes/validity-years.pipe";
import { CommonModule, NgFor, NgIf, NgTemplateOutlet } from "@angular/common";
import { Component, DestroyRef, OnDestroy, OnInit } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { FlexLayoutModule } from "@angular/flex-layout";
import { MatBottomSheet } from "@angular/material/bottom-sheet";
import { MatButtonModule } from "@angular/material/button";
import { MatSnackBar, MatSnackBarModule } from "@angular/material/snack-bar";
import { ActivatedRoute, Router, RouterLink, RouterModule } from "@angular/router";

import { TranslocoModule, TranslocoService } from "@jsverse/transloco";

import { CopyToClipboardBase } from "app/base/copy-to-clipboard/copy-to-clipboard.base";
import { ChromeService } from "app/chrome.service";
import { MyArNSComponent } from "app/my-arns/my-arns.component";
import { WalletSeedPhraseSheetComponent } from "app/wallet/wallet-seed-phrase-sheet/wallet-seed-phrase-sheet.component";
import { SeedRevealAuthorizationService } from "app/services/seed-reveal-authorization.service";
import { AddressMaskPipe } from "app/pipes/address-mask.pipe";
import { TagModel, TagsService } from "app/tags.service";
import { VaultService } from "app/vault.service";
import { Network, WalletService } from "app/wallet.service";
import { ZelfLoaderComponent } from "app/zelf-loader/zelf-loader.component";
import { environment } from "environments/environment";

@Component({
    imports: [ValidityYearsPipe, 
        CommonModule,
        NgFor,
        NgIf,
        FlexLayoutModule,
        MatButtonModule,
        TranslocoModule,
        RouterLink,
        RouterModule,
        NgTemplateOutlet,
        MatSnackBarModule,
        AddressMaskPipe,
        ZelfLoaderComponent,
    ],
    selector: "wallet",
    styleUrls: ["./wallet.component.scss", "../main.scss"],
    templateUrl: "./wallet.component.html",
})
export class WalletComponent extends CopyToClipboardBase implements OnInit, OnDestroy {
    private _showArnsInstructions: boolean = true;

    loading: boolean = true;
    networks: Network[] = [];
    parameters: any = {};
    selectedTab: string = "addresses";
    syncing: boolean = false;
    wallet: Partial<TagModel> = {};

    constructor(
        private _activatedRoute: ActivatedRoute,
        private _bottomSheet: MatBottomSheet,
        private _destroyRef: DestroyRef,
        private _router: Router,
        private _vaultService: VaultService,
        private _walletService: WalletService,
        private _tagsService: TagsService,
        protected _chromeService: ChromeService,
        protected _snackBar: MatSnackBar,
        protected _translocoService: TranslocoService,
        private _seedReveal: SeedRevealAuthorizationService
    ) {
        super(_chromeService, _snackBar, _translocoService);

        this._chromeService.onMyArnsDontShowAgainChanged$.pipe(takeUntilDestroyed(this._destroyRef)).subscribe((value) => {
            this._showArnsInstructions = !value;
        });
    }

    async ngOnInit(): Promise<void> {
        this._showArnsInstructions = (await this._chromeService.getItem("myArnsDontShowAgain")) !== true;

        await this._resolveWalletFromRoute();

        this.parameters = (await this._chromeService.getItem("parameters")) || {};

        await this._chromeService.removeItem("parameters");

        // #179: also when coming back from the face check that was started in this sheet, so the words show right away.
        const shouldOpenSeedPhraseSheet =
            this.parameters.openSeedPhraseSheet === true || this._seedReveal.has(SeedRevealAuthorizationService.scopeForWallet(this.wallet));

        if (this.parameters.openMyArnsBottomSheet) this.openMyArnsBottomSheet();

        await this._updateWallet();

        await this._initNetworks();

        this.loading = false;

        if (shouldOpenSeedPhraseSheet) this.openSeedPhraseSheet();
    }

    ngOnDestroy(): void {
        this._vaultService.mnemonic = "";
    }

    get showZelfLinkButton(): boolean {
        return !!this.wallet?.fullTagName && this.wallet?.publicData?.type === "mainnet";
    }

    get showSyncButton(): boolean {
        return !!this.wallet?.fullTagName && !this._chromeService.isExtension;
    }

    get showExtendSubscriptionButton(): boolean {
        return !!this.wallet?.fullTagName;
    }

    get showDownloadQrButton(): boolean {
        return !!this.wallet?.fullTagName && !!this.wallet?.image;
    }

    get showSeedPhraseButton(): boolean {
        return !!this.wallet?.fullTagName;
    }

    private async _resolveWalletFromRoute(): Promise<void> {
        const zelfName = this._activatedRoute.snapshot.queryParams["zelfName"] as string | undefined;

        if (!zelfName) {
            this.wallet = (await this._walletService.getCurrentWallet()) || {};

            return;
        }

        const { wallet, wallets } = await this._walletService.getAllWalletsFromStorage();
        const fromList = wallets.find((w) => w.tagName?.toLowerCase() === zelfName.toLowerCase());

        if (fromList && wallet && this._walletService.walletIdentityEquals(fromList, wallet)) {
            this.wallet = wallet;
        } else {
            this.wallet = fromList || wallet || ({} as TagModel);
        }

        if (this.wallet?.tagName || this.wallet?.fullTagName) {
            await this._walletService.switchWallet(this.wallet as TagModel);
        }
    }

    private async _updateWallet(): Promise<void> {
        const updatedWallet = await this._tagsService.refreshTagPublicData(this.wallet as TagModel);

        if (!updatedWallet) return;

        this.wallet = updatedWallet;
        this._walletService.updateWallet(this.wallet);
    }

    private async _initNetworks(): Promise<void> {
        this.networks = await this._walletService.getAvailableWalletNetworks(null);
    }

    async copyToClipboard(value: string): Promise<void> {
        await this._copyToClipboard(value);
    }

    copyToClipboardForNetwork(event: Event, network: Network): void {
        event.preventDefault();
        event.stopPropagation();
        this._copyToClipboard(network.address);
    }

    downloadQRCode(): void {
        const link = document.createElement("a");

        link.href = this.wallet?.image as string;

        link.download = `zelfproof_${this.wallet?.fullTagName}.png`;

        link.click();
    }

    getWalletStatus(): string {
        if (this.wallet?.publicData?.isExpired) return "expired";

        return this.wallet?.isMainnet ? "active" : "hold";
    }

    isExpired(): boolean {
        return !!this.wallet?.publicData?.isExpired;
    }

    openMyArnsBottomSheet(): void {
        this._bottomSheet.open(MyArNSComponent, {
            backdropClass: "zelf-backdrop",
            panelClass: "zelf-bottom-sheet",
            data: { wallet: this.wallet },
        });
    }

    openSeedPhraseSheet(): void {
        this._bottomSheet.open(WalletSeedPhraseSheetComponent, {
            backdropClass: "zelf-backdrop",
            panelClass: "zelf-bottom-sheet",
            data: { wallet: this.wallet },
        });
    }

    async syncWallet(): Promise<void> {
        if (this.syncing || !this.wallet?.fullTagName) return;

        this.syncing = true;

        try {
            await this._updateWallet();
            await this._initNetworks();
        } finally {
            this.syncing = false;
        }
    }

    extendRegistration(): void {
        const tagName = (this.wallet as TagModel)?.tagName;
        const domain = (this.wallet as TagModel)?.publicData?.domain;
        const duration = 1;

        this._router.navigate(["/external-link"], {
            queryParams: {
                externalUrl: `${environment.paymentDomainUrl}?tagname=${tagName}&domain=${domain}&duration=${duration}`,
            },
        });
    }

    selectTab(tab: string): void {
        this.selectedTab = tab;
    }
}
