import { NgModule } from "@angular/core";
import { RouterModule, Routes } from "@angular/router";
import { environment } from "../environments/environment";

import { LoginGuard } from "./guards/login.guard";

import { ExternalRedirectGuard } from "./guards/external-redirect.guard";
import { MnemonicGuard } from "./guards/mnemonic.guard";
import { MnemonicInVaultGuard } from "./guards/mnemonic-in-vault.guard";
import { MnemonicInVaultZelfidGuard } from "./guards/mnemonic-in-vault-zelfid.guard";
import { MnemonicZelfidGuard } from "./guards/mnemonic-zelfid.guard";
import { OnboardingGuard } from "./guards/onboarding.guard";
import { OnboardingZelfidGuard } from "./guards/onboarding-zelfid.guard";
import { PasswordGuard } from "./guards/password.guard";
import { PasswordZelfidGuard } from "./guards/password-zelfid.guard";
import { PopoutOnlyGuard } from "./guards/popout-only.guard";
import { WelcomeCompleteWalletGuard } from "./guards/welcome-complete-wallet.guard";
import { WelcomeZelfidCompleteWalletGuard } from "./guards/welcome-zelfid-complete-wallet.guard";
import { ZelfAuthenticatorZotpGuard } from "./guards/zelf-authenticator-zotp.guard";
import { ZelfKeysNoteGuard } from "./guards/zelf-keys-note.guard";
import { ZelfKeysPasswordGuard } from "./guards/zelf-keys-password.guard";
import { ZelfKeysPaymentCardGuard } from "./guards/zelf-keys-payment-card.guard";
import { ZelfKeysResultGuard } from "./guards/zelf-keys-result.guard";
import { ZelfKeysStartGuard } from "./guards/zelf-keys-start.guard";
import { ZelfIdNameGuard } from "./guards/zelf-id-name.guard";
import { ZelfNameGuard } from "./guards/zelf-name.guard";
import { DomainToWalletManageGuard } from "./guards/domain-to-wallet-manage.guard";
import { ZelfWalletGuard } from "./guards/zelf-wallet.guard";
import { JWTResolver } from "./resolvers/jwt.resolver";
import { SecurityBiometricsComponent } from "./security-biometrics/security-biometrics.component";
import { SecurityZelfidBiometricsComponent } from "./security-zelfid-biometrics/security-zelfid-biometrics";

const routes: Routes = [
    {
        path: "",
        redirectTo: "home",
        pathMatch: "full",
    },
    {
        path: "",
        canActivate: [LoginGuard, ZelfWalletGuard],
        loadComponent: () => import("./zelf-app/zelf-app.component").then((m) => m.ZelfAppComponent),
        resolve: {
            auth: JWTResolver,
        },
        children: [
            {
                path: "home",
                loadComponent: () => import("./home/home.component").then((m) => m.HomeComponent),
                data: { animation: "HomePage" },
            },
            {
                path: "wallet-manage",
                loadComponent: () => import("./wallet/wallet.component").then((m) => m.WalletComponent),
            },
            {
                path: "apps",
                loadComponent: () => import("./apps-hub/apps-hub.component").then((m) => m.AppsHubComponent),
            },
            {
                path: "nft-asset/:id",
                loadComponent: () => import("./nft-asset-detail/nft-asset-detail.component").then((m) => m.NftAssetDetailComponent),
            },
            {
                path: "nft-import",
                loadComponent: () => import("./nft-import/nft-import.component").then((m) => m.NftImportComponent),
            },
            {
                path: "manage-domains",
                loadComponent: () => import("./manage-domains/manage-domains.component").then((m) => m.ManageDomainsComponent),
            },
            {
                path: "domain",
                pathMatch: "prefix",
                canActivate: [DomainToWalletManageGuard],
                children: [],
            },
            {
                path: "domain-purchase",
                pathMatch: "prefix",
                loadComponent: () => import("./domain-purchase/domain-purchase.component").then((m) => m.DomainPurchaseComponent),
            },
            {
                path: "wallet",
                loadComponent: () => import("./zelf-wallet/zelf-wallet.component").then((m) => m.ZelfWalletComponent),
                data: { animation: "WalletPage" },
            },
            {
                path: "asset",
                loadComponent: () => import("./token-detail/token-detail.component").then((m) => m.TokenDetailComponent),
            },
            {
                // #147: add / remove Stellar trustlines (USDC, EURC or any CODE + issuer).
                path: "stellar-assets",
                loadComponent: () => import("./stellar-assets/stellar-assets.component").then((m) => m.StellarAssetsComponent),
            },
            {
                path: "activity",
                loadComponent: () => import("./zelf-activity/zelf-activity.component").then((m) => m.ZelfActivityComponent),
            },
            {
                path: "settings",
                loadComponent: () => import("./zelf-settings/zelf-settings.component").then((m) => m.ZelfSettingsComponent),
            },
            {
                path: "zelf-id",
                redirectTo: "wallet-manage",
                pathMatch: "full",
            },
            // #29: zAI, zChats and zSignals are retired from the app. Old links/bookmarks land on Home.
            { path: "zelf-ai", redirectTo: "home", pathMatch: "full" },
            { path: "zelf-chat", redirectTo: "home", pathMatch: "full" },
            { path: "zelf-signals", redirectTo: "home", pathMatch: "full" },
            {
                // #29: Legacy has no extension module yet; the menu entry opens a "coming soon" screen.
                path: "legacy",
                loadComponent: () => import("./shared/feature-coming-soon.component").then((m) => m.FeatureComingSoonComponent),
                data: { titleKey: "common.legacy", bodyKey: "common.legacy_coming_soon", iconUrl: "assets/icons/legacy_icon.svg" },
            },
            { path: "swap", loadComponent: () => import("./swap/swap.component").then((m) => m.SwapComponent) },
            {
                path: "transaction/:hash",
                loadComponent: () => import("./transaction-receipt/transaction-receipt.component").then((m) => m.TransactionReceiptComponent),
            },
            {
                path: "receive",
                children: [
                    {
                        path: "",
                        loadComponent: () => import("./receive-currency/receive-currency.component").then((m) => m.ReceiveCurrencyComponent),
                        data: { animation: "ReceivePage" },
                    },
                    {
                        path: "qr/:network",
                        loadComponent: () => import("./receive-qr/receive-qr.component").then((m) => m.ReceiveQrComponent),
                        data: { animation: "ReceiveQrPage" },
                    },
                ],
            },
            {
                path: "send",
                children: [
                    {
                        path: "",
                        loadComponent: () => import("./send-currency/send-currency.component").then((m) => m.SendCurrencyComponent),
                    },
                    {
                        path: "transaction",
                        loadComponent: () => import("./send-transaction/send-transaction.component").then((m) => m.SendTransactionComponent),
                    },
                    {
                        path: "confirmation",
                        loadComponent: () => import("./send-confirm/send-confirm.component").then((m) => m.SendConfirmComponent),
                    },
                ],
            },
            {
                path: "zelf-authenticator",
                loadComponent: () =>
                    import("./zelf-authenticator/zelf-authenticator-dashboard.component").then((m) => m.ZelfAuthenticatorDashboardComponent),
                children: [
                    {
                        path: "",
                        loadComponent: () =>
                            import("./zelf-authenticator/zelf-authenticator.component").then((m) => m.ZelfAuthenticatorComponent),
                    },
                    {
                        path: "new",
                        loadComponent: () => import("./zelf-authenticator/add-zotp/add-zotp.component").then((m) => m.AddZotpComponent),
                    },
                    {
                        path: "import",
                        loadComponent: () =>
                            import("./zelf-authenticator/transfer/import/zotp-import.component").then((m) => m.ZotpImportComponent),
                    },
                    {
                        path: "detail",
                        loadComponent: () => import("./zelf-authenticator/zotp-detail/zotp-detail.component").then((m) => m.ZotpDetailComponent),
                        canActivate: [ZelfAuthenticatorZotpGuard],
                    },
                ],
            },
            {
                path: "rewards",
                loadComponent: () => import("./rewards/rewards.component").then((m) => m.RewardsComponent),
            },
            {
                path: "rewards/daily",
                loadComponent: () => import("./rewards/daily-rewards/daily-rewards.component").then((m) => m.DailyRewardsComponent),
            },
            {
                path: "rewards/redeem",
                loadComponent: () => import("./rewards/redeem-zns/redeem-zns.component").then((m) => m.RedeemZnsComponent),
            },
            {
                path: "rewards/invite",
                loadComponent: () => import("./rewards/invite-friends/invite-friends.component").then((m) => m.InviteFriendsComponent),
            },
            {
                path: "rewards/claim",
                loadComponent: () => import("./rewards/claim-reward/claim-reward.component").then((m) => m.ClaimRewardComponent),
            },
            {
                path: "rewards/first-transaction",
                loadComponent: () => import("./rewards/first-transaction/first-transaction.component").then((m) => m.FirstTransactionComponent),
            },
            {
                path: "zelf-keys",
                loadComponent: () => import("./zelf-keys/zelf-keys-dashboard.component").then((m) => m.ZelfKeysDashboardComponent),
                children: [
                    // Open vault immediately (shows in-screen loading). Empty vault syncs to /start after data loads.
                    { path: "", redirectTo: "vault", pathMatch: "full" },
                    {
                        path: "start",
                        loadComponent: () => import("./zelf-keys/zelf-keys-start/zelf-keys-start.component").then((m) => m.ZelfKeysStartComponent),
                        canActivate: [ZelfKeysStartGuard],
                    },
                    {
                        path: "vault",
                        loadComponent: () => import("./zelf-keys/zelf-keys-vault/zelf-keys-vault.component").then((m) => m.ZelfKeysVaultComponent),
                    },
                    { path: "passwords", pathMatch: "full", redirectTo: "vault" },
                    { path: "notes", pathMatch: "full", redirectTo: "vault" },
                    { path: "payment-cards", pathMatch: "full", redirectTo: "vault" },
                    {
                        path: "notes/new",
                        loadComponent: () =>
                            import("./zelf-keys/zelf-keys-notes/zelf-keys-note-form/zelf-keys-note-form.component").then(
                                (m) => m.NoteFormComponent
                            ),
                    },
                    {
                        path: "notes/result",
                        loadComponent: () =>
                            import("./zelf-keys/zelf-keys-notes/zelf-keys-note-result/zelf-keys-note-result.component").then(
                                (m) => m.ZelfKeysNoteResultComponent
                            ),
                        canActivate: [ZelfKeysResultGuard],
                    },
                    {
                        path: "notes/detail",
                        loadComponent: () =>
                            import("./zelf-keys/zelf-keys-notes/zelf-keys-note-detail/zelf-keys-note-detail.component").then(
                                (m) => m.ZelfKeysNoteDetailComponent
                            ),
                        canActivate: [ZelfKeysNoteGuard],
                    },
                    {
                        path: "passwords/new",
                        loadComponent: () =>
                            import("./zelf-keys/zelf-keys-passwords/zelf-keys-password-form/zelf-keys-password-form.component").then(
                                (m) => m.PasswordFormComponent
                            ),
                    },
                    {
                        path: "passwords/result",
                        loadComponent: () =>
                            import("./zelf-keys/zelf-keys-passwords/zelf-keys-password-result/zelf-keys-password-result.component").then(
                                (m) => m.ZelfKeysPasswordResultComponent
                            ),
                        canActivate: [ZelfKeysResultGuard],
                    },
                    {
                        path: "passwords/detail",
                        loadComponent: () =>
                            import("./zelf-keys/zelf-keys-passwords/zelf-keys-password-detail/zelf-keys-password-detail.component").then(
                                (m) => m.ZelfKeysPasswordDetailComponent
                            ),
                        canActivate: [ZelfKeysPasswordGuard],
                    },
                    {
                        path: "shares",
                        loadComponent: () =>
                            import("./zelf-keys/zelf-keys-passwords/password-share/password-shares-list.component").then(
                                (m) => m.PasswordSharesListComponent
                            ),
                    },
                    {
                        path: "payment-cards/new",
                        loadComponent: () =>
                            import("./zelf-keys/zelf-keys-payment-cards/zelf-keys-payment-card-form/zelf-keys-payment-card-form.component").then(
                                (m) => m.ZelfKeysPaymentCardFormComponent
                            ),
                    },
                    {
                        path: "payment-cards/result",
                        loadComponent: () =>
                            import("./zelf-keys/zelf-keys-payment-cards/zelf-keys-payment-card-result/zelf-keys-payment-card-result.component").then(
                                (m) => m.ZelfKeysPaymentCardResultComponent
                            ),
                        canActivate: [ZelfKeysResultGuard],
                    },
                    {
                        path: "payment-cards/detail",
                        loadComponent: () =>
                            import("./zelf-keys/zelf-keys-payment-cards/zelf-keys-payment-card-detail/zelf-keys-payment-card-detail.component").then(
                                (m) => m.ZelfKeysPaymentCardDetailComponent
                            ),
                        canActivate: [ZelfKeysPaymentCardGuard],
                    },
                    {
                        path: "billing",
                        loadComponent: () =>
                            import("./zelf-keys/zelf-keys-billing/zelf-keys-billing.component").then((m) => m.ZelfKeysBillingComponent),
                    },
                    {
                        path: "billing/stripe-checkout",
                        loadComponent: () =>
                            import("./zelf-keys/zelf-keys-billing/stripe-checkout-status/stripe-checkout-status.component").then(
                                (m) => m.StripeCheckoutStatusComponent
                            ),
                    },
                ],
            },
        ],
    },
    {
        path: "welcome",
        loadComponent: () => import("./zelf-app/zelf-app.component").then((m) => m.ZelfAppComponent),
        canActivate: [OnboardingGuard],
        resolve: {
            auth: JWTResolver,
        },
        children: [
            {
                path: "",
                loadComponent: () => import("./welcome-onboarding/welcome-onboarding.component").then((m) => m.WelcomeOnboardingComponent),
            },
            {
                path: "claim",
                loadComponent: () => import("./welcome-claim/welcome-claim.component").then((m) => m.WelcomeClaimComponent),
            },
            {
                path: "find",
                loadComponent: () => import("./welcome-find/welcome-find.component").then((m) => m.WelcomeFindComponent),
                canActivate: [],
            },
            {
                path: "available",
                loadComponent: () => import("./welcome-available/welcome-available.component").then((m) => m.WelcomeAvailableComponent),
                canActivate: [ZelfNameGuard],
            },
            {
                path: "registered",
                loadComponent: () => import("./welcome-registered/welcome-registered.component").then((m) => m.WelcomeRegisteredComponent),
                canActivate: [ZelfNameGuard],
            },
            {
                path: "import",
                loadComponent: () => import("./welcome-import/welcome-import.component").then((m) => m.WelcomeImportComponent),
                canActivate: [ZelfNameGuard],
            },
            {
                path: "find-import-mnemonic",
                loadComponent: () =>
                    import("./welcome-find-import-mnemonic/welcome-find-import-mnemonic.component").then((m) => m.WelcomeFindImportMnemonicComponent),
            },
            {
                path: "find-import-claim",
                loadComponent: () =>
                    import("./welcome-find-import-claim/welcome-find-import-claim.component").then((m) => m.WelcomeFindImportClaimComponent),
                canActivate: [MnemonicInVaultGuard],
            },
            {
                path: "offline-import",
                loadComponent: () => import("./welcome-offline-import/welcome-offline-import.component").then((m) => m.WelcomeOfflineImportComponent),
                canActivate: [ZelfNameGuard],
            },
            {
                path: "grace",
                loadComponent: () => import("./welcome-grace/welcome-grace.component").then((m) => m.WelcomeGraceComponent),
                canActivate: [ZelfNameGuard],
            },
            {
                path: "recover",
                loadComponent: () => import("./welcome-recover/welcome-recover.component").then((m) => m.WelcomeRecoverComponent),
                canActivate: [ZelfNameGuard],
            },
            {
                path: "complete",
                loadComponent: () => import("./welcome-complete/welcome-complete.component").then((m) => m.WelcomeCompleteComponent),
                canActivate: [ZelfNameGuard, WelcomeCompleteWalletGuard],
            },
        ],
    },
    {
        path: "security",
        loadComponent: () => import("./zelf-app/zelf-app.component").then((m) => m.ZelfAppComponent),
        canActivate: [ZelfNameGuard],
        resolve: {
            auth: JWTResolver,
        },
        children: [
            {
                path: "",
                loadComponent: () => import("./security/security.component").then((m) => m.SecurityComponent),
            },
            {
                path: "password",
                loadComponent: () => import("./security-password/security-password.component").then((m) => m.SecurityPasswordComponent),
                canActivate: [MnemonicGuard],
            },
            {
                path: "biometrics",
                loadComponent: () => import("./security-biometrics/security-biometrics.component").then((m) => m.SecurityBiometricsComponent),
                canActivate: [PasswordGuard, MnemonicGuard],
                canDeactivate: [(component: SecurityBiometricsComponent) => component.canNavigateAway()],
            },
        ],
    },
    {
        path: "welcome-zelfid", // zelf id v4
        loadComponent: () => import("./zelf-app/zelf-app.component").then((m) => m.ZelfAppComponent),
        canActivate: [OnboardingZelfidGuard],
        resolve: {
            auth: JWTResolver,
        },
        children: [
            {
                path: "",
                loadComponent: () => import("./welcome-zelfid-onboarding/welcome-zelfid-onboarding").then((m) => m.WelcomeZelfidOnboardingComponent),
            },
            {
                path: "claim",
                loadComponent: () => import("./welcome-zelfid-claim/welcome-zelfid-claim").then((m) => m.WelcomeZelfidClaimComponent),
            },
            {
                path: "find",
                loadComponent: () => import("./welcome-zelfid-find/welcome-zelfid-find").then((m) => m.WelcomeZelfidFindComponent),
            },
            {
                path: "available",
                loadComponent: () => import("./welcome-zelfid-available/welcome-zelfid-available").then((m) => m.WelcomeZelfidAvailableComponent),
                canActivate: [ZelfIdNameGuard],
            },
            {
                path: "registered",
                loadComponent: () => import("./welcome-zelfid-registered/welcome-zelfid-registered").then((m) => m.WelcomeZelfidRegisteredComponent),
                canActivate: [ZelfIdNameGuard],
            },
            {
                path: "import",
                loadComponent: () => import("./welcome-zelfid-import/welcome-zelfid-import").then((m) => m.WelcomeZelfidImportComponent),
                canActivate: [ZelfIdNameGuard],
            },
            {
                path: "import-qr",
                loadComponent: () => import("./welcome-zelfid-import-qr/welcome-zelfid-import-qr").then((m) => m.WelcomeZelfidImportQrComponent),
                canActivate: [ZelfIdNameGuard],
            },
            {
                path: "find-import-mnemonic",
                loadComponent: () =>
                    import("./welcome-zelfid-find-import-mnemonic/welcome-zelfid-find-import-mnemonic").then(
                        (m) => m.WelcomeZelfidFindImportMnemonicComponent
                    ),
            },
            {
                path: "find-import-claim",
                loadComponent: () =>
                    import("./welcome-zelfid-find-import-claim/welcome-zelfid-find-import-claim").then(
                        (m) => m.WelcomeZelfidFindImportClaimComponent
                    ),
                canActivate: [MnemonicInVaultZelfidGuard],
            },
            {
                path: "offline-import",
                loadComponent: () =>
                    import("./welcome-zelfid-offline-import/welcome-zelfid-offline-import").then((m) => m.WelcomeZelfidOfflineImportComponent),
                canActivate: [ZelfIdNameGuard],
            },
            {
                path: "grace",
                loadComponent: () => import("./welcome-zelfid-grace/welcome-zelfid-grace").then((m) => m.WelcomeZelfidGraceComponent),
                canActivate: [ZelfIdNameGuard],
            },
            {
                path: "recover",
                loadComponent: () => import("./welcome-zelfid-recover/welcome-zelfid-recover").then((m) => m.WelcomeZelfidRecoverComponent),
                canActivate: [ZelfIdNameGuard],
            },
            {
                path: "complete",
                loadComponent: () => import("./welcome-zelfid-complete/welcome-zelfid-complete").then((m) => m.WelcomeZelfidCompleteComponent),
                canActivate: [ZelfIdNameGuard, WelcomeZelfidCompleteWalletGuard],
            },
        ],
    },
    {
        path: "security-zelfid",
        loadComponent: () => import("./zelf-app/zelf-app.component").then((m) => m.ZelfAppComponent),
        canActivate: [ZelfIdNameGuard],
        resolve: {
            auth: JWTResolver,
        },
        children: [
            {
                path: "",
                loadComponent: () => import("./security-zelfid/security-zelfid").then((m) => m.SecurityZelfidComponent),
            },
            {
                path: "password",
                loadComponent: () => import("./security-zelfid-password/security-zelfid-password").then((m) => m.SecurityZelfidPasswordComponent),
                canActivate: [MnemonicZelfidGuard],
            },
            {
                path: "biometrics",
                loadComponent: () =>
                    import("./security-zelfid-biometrics/security-zelfid-biometrics").then((m) => m.SecurityZelfidBiometricsComponent),
                canActivate: [PasswordZelfidGuard, MnemonicZelfidGuard],
                canDeactivate: [(component: SecurityZelfidBiometricsComponent) => component.canNavigateAway()],
            },
        ],
    },
    {
        path: "dapp",
        loadComponent: () => import("./zelf-app/zelf-app.component").then((m) => m.ZelfAppComponent),
        resolve: {
            auth: JWTResolver,
        },
        children: [
            {
                path: "connect",
                loadComponent: () => import("./dapp-connect/dapp-connect.component").then((m) => m.DappConnectComponent),
            },
            {
                path: "sign",
                loadComponent: () => import("./dapp-sign/dapp-sign.component").then((m) => m.DappSignComponent),
            },
        ],
    },
    {
        path: "popout-decryptor",
        loadComponent: () => import("./popout-decryptor/popout-decryptor.component").then((m) => m.PopoutDecryptorComponent),
        canActivate: [PopoutOnlyGuard],
    },
    {
        path: "session-error",
        loadComponent: () => import("./session-error/session-error.component").then((m) => m.SessionErrorComponent),
    },
    {
        path: "external-link",
        loadComponent: () => import("./session-error/session-error.component").then((m) => m.SessionErrorComponent),
        data: { externalUrl: `${environment.paymentDomainUrl}` },
        canActivate: [ExternalRedirectGuard],
    },
];

if (environment.production) {
    routes.push({
        path: "e2e-test",
        loadChildren: () => import("./testing/e2e-test-helpers/e2e-test-helpers.module").then((m) => m.E2ETestHelpersModule),
    });
}

if (!environment.production) {
    routes.push({
        path: "qa/password-share",
        loadComponent: () => import("./qa/password-share-preview.component").then((m) => m.PasswordSharePreviewComponent),
    });
}

@NgModule({
    imports: [RouterModule.forRoot(routes, { useHash: true })],
    exports: [RouterModule],
})
export class AppRoutingModule {}
