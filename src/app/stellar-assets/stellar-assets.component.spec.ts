import { ComponentFixture, TestBed } from "@angular/core/testing";
import { MatSnackBar } from "@angular/material/snack-bar";
import { ActivatedRoute, provideRouter } from "@angular/router";
import { DefaultTranspiler, TRANSLOCO_LOADER, TRANSLOCO_TRANSPILER, TranslocoService } from "@jsverse/transloco";
import { Keypair } from "@stellar/stellar-sdk";
import { of } from "rxjs";

import { StellarService, StellarTrustlineOverview } from "app/services/stellar.service";
import { TagsService } from "app/tags.service";
import { TranslocoTestingModule } from "app/testing/transloco-testing.module";
import { VaultService } from "app/vault.service";
import { WalletService } from "app/wallet.service";
import { ZelfIdsService } from "app/zelf-ids.service";
import * as enJson from "../../assets/i18n/en.json";
import { StellarAssetsComponent } from "./stellar-assets.component";
import { StellarTrustlineFlowService } from "./stellar-trustline-flow.service";

const USDC_ISSUER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const ADDRESS = Keypair.random().publicKey();

/** Real English copy for this screen, as flat keys (the testing interceptor stores translations as given). */
function englishCopy(): Record<string, string> {
    const en = (enJson as any).default || enJson;
    const flat: Record<string, string> = {};

    for (const section of ["stellar_assets", "errors", "common"]) {
        for (const [k, v] of Object.entries(en[section] as Record<string, unknown>)) {
            if (typeof v === "string") flat[`${section}.${k}`] = v;
        }
    }

    return flat;
}

/** #147: renders the Stellar assets screen (list and confirm) with the real English copy. */
describe("StellarAssetsComponent (render)", () => {
    let fixture: ComponentFixture<StellarAssetsComponent>;
    let overview: StellarTrustlineOverview;

    const flush = async () => {
        for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
    };
    const text = () => (fixture.nativeElement as HTMLElement).textContent?.replace(/\s+/g, " ") || "";
    const buttons = () => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll("button")) as HTMLButtonElement[];
    const button = (label: string) => buttons().find((b) => b.textContent?.trim() === label);

    async function render(o: Partial<StellarTrustlineOverview> = {}) {
        overview = {
            accountExists: true,
            trustlines: [],
            nativeBalanceXlm: 5,
            minReserveXlm: 1,
            spendableXlm: 3.99999,
            baseReserveXlm: 0.5,
            feeXlm: 0.00001,
            activationXlm: 1,
            ...o,
        };

        await TestBed.configureTestingModule({
            imports: [StellarAssetsComponent, TranslocoTestingModule],
            providers: [
                provideRouter([]),
                // The shared testing transpiler predates Transloco's object signature; use the real one to check copy.
                { provide: TRANSLOCO_TRANSPILER, useClass: DefaultTranspiler },
                // Synchronous copy instead of the shared HTTP loader, so rendering never waits on a request.
                { provide: TRANSLOCO_LOADER, useValue: { getTranslation: () => of(englishCopy()) } },
                { provide: ActivatedRoute, useValue: { snapshot: { queryParams: { from: "asset" } } } },
                { provide: MatSnackBar, useValue: { open: jasmine.createSpy("open") } },
                { provide: StellarService, useValue: { getTrustlineOverview: jasmine.createSpy().and.callFake(async () => overview) } },
                { provide: TagsService, useValue: {} },
                { provide: ZelfIdsService, useValue: {} },
                {
                    provide: VaultService,
                    useValue: { remainingAttempts: 3, password: "", mnemonic: "", biometricsRequired: async () => true },
                },
                {
                    provide: WalletService,
                    useValue: {
                        getCurrentWallet: async () => ({
                            tagName: "qa",
                            pgp: { encryptedMessage: "m", privateKey: "k" },
                            publicData: { hasPassword: "true", xlmAddress: ADDRESS },
                        }),
                    },
                },
            ],
        }).compileComponents();

        const transloco = TestBed.inject(TranslocoService);
        transloco.setTranslation(englishCopy(), "en", { merge: true });
        transloco.setActiveLang("en");

        fixture = TestBed.createComponent(StellarAssetsComponent);
        fixture.detectChanges(); // runs the async ngOnInit
        await flush();
        fixture.detectChanges();
    }

    afterEach(() => {
        fixture?.destroy();
        TestBed.inject(StellarTrustlineFlowService).clear();
    });

    it("lists USDC and EURC by Circle with the 0.5 XLM reserve note and an Add button each", async () => {
        await render();

        expect(text()).toContain("Stellar assets");
        expect(text()).toContain("Each trustline locks 0.5 XLM of your balance");
        expect(text()).toContain("USDC · Circle");
        expect(text()).toContain("EURC · Circle");
        expect(text()).toContain("Issuer: GA5Z…KZVN");
        expect(text()).toContain("Available XLM");
        expect(buttons().filter((b) => b.textContent?.trim() === "Add").length).toBe(2);
        expect(
            buttons()
                .filter((b) => b.textContent?.trim() === "Add")
                .every((b) => !b.disabled)
        ).toBeTrue();
    });

    it("an active trustline shows its balance and Remove is disabled until the balance is 0", async () => {
        await render({
            trustlines: [{ code: "USDC", issuer: USDC_ISSUER, balance: "2.5", limit: "1000", buyingLiabilities: "0" }],
            minReserveXlm: 1.5,
        });

        expect(text()).toContain("Active · Balance 2.5");
        expect(button("Remove")?.disabled).toBeTrue();
        expect(text()).toContain("You can only remove an asset when its balance is 0.");
    });

    it("an inactive account explains how to activate it and cannot add assets", async () => {
        await render({ accountExists: false, nativeBalanceXlm: 0, spendableXlm: 0 });

        expect(text()).toContain("Your Stellar account is not active yet. Receive at least 1 XLM");
        expect(
            buttons()
                .filter((b) => b.textContent?.trim() === "Add")
                .every((b) => b.disabled)
        ).toBeTrue();
    });

    it("Add opens the confirmation with issuer, reserve, fee, password and Verify (face) after the window", async () => {
        await render();

        button("Add")!.click();
        await flush();
        fixture.detectChanges();

        expect(text()).toContain("Add USDC");
        expect(text()).toContain(USDC_ISSUER);
        expect(text()).toContain("+0.5 XLM");
        expect(text()).toContain("0.00001 XLM");
        expect(text()).toContain("0.5 XLM of your balance will be locked while USDC is active");
        expect((fixture.nativeElement as HTMLElement).querySelector("#stellar-assets-password")).not.toBeNull();
        expect(button("Verify")).toBeDefined();
        expect(button("Cancel")).toBeDefined();

        button("Cancel")!.click();
        fixture.detectChanges();

        expect(fixture.componentInstance.pending).toBeNull();
        expect(text()).toContain("USDC · Circle");
    });
});
