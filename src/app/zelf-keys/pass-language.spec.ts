import { CUSTOM_ELEMENTS_SCHEMA } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideNoopAnimations } from "@angular/platform-browser/animations";
import { MatBottomSheet } from "@angular/material/bottom-sheet";
import { MatSnackBar } from "@angular/material/snack-bar";
import { ActivatedRoute, convertToParamMap, Router } from "@angular/router";
import { TranslocoService, TranslocoTestingModule } from "@jsverse/transloco";
import { Subject } from "rxjs";

import * as enJson from "../../assets/i18n/en.json";
import * as esJson from "../../assets/i18n/es.json";
import * as krJson from "../../assets/i18n/kr.json";
import { ChromeService } from "../chrome.service";
import { HttpWrapperService } from "../http-wrapper.service";
import { AutofillDataService } from "../services/autofill-data.service";
import { DataPassingService } from "../services/data-passing.service";
import { ZelfKeysDataService } from "../services/zelf-keys-data.service";
import { WalletService } from "../wallet.service";
import { ZelfKeysPlanLimitCoordinator } from "./plan-limits/zelf-keys-plan-limit.coordinator";
import { ZelfKeysPlanUsageComponent } from "./plan-limits/zelf-keys-plan-usage.component";
import { ZelfKeysNoteResultComponent } from "./zelf-keys-notes/zelf-keys-note-result/zelf-keys-note-result.component";
import { PasswordFormComponent } from "./zelf-keys-passwords/zelf-keys-password-form/zelf-keys-password-form.component";
import { ZelfKeysPasswordResultComponent } from "./zelf-keys-passwords/zelf-keys-password-result/zelf-keys-password-result.component";
import { ZelfKeysPaymentCardResultComponent } from "./zelf-keys-payment-cards/zelf-keys-payment-card-result/zelf-keys-payment-card-result.component";

const load = (json: unknown): Record<string, unknown> => (json as { default?: Record<string, unknown> }).default || (json as Record<string, unknown>);

function values(json: unknown, out: string[] = []): string[] {
    for (const child of Object.values((json || {}) as Record<string, unknown>)) {
        if (typeof child === "string") out.push(child.trim());
        else values(child, out);
    }

    return out;
}

/** Every text, title, alt, and placeholder on the screen. */
function shown(fixture: ComponentFixture<unknown>): string[] {
    const root = fixture.nativeElement as HTMLElement;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const texts: string[] = [];

    while (walker.nextNode()) texts.push((walker.currentNode.textContent || "").trim());
    root.querySelectorAll("[title], [alt], [placeholder], [aria-label]").forEach((element) => {
        for (const name of ["title", "alt", "placeholder", "aria-label"]) texts.push(element.getAttribute(name) || "");
    });

    return texts.filter(Boolean);
}

/** Texts on the screen that only exist in English. */
function englishLeft(fixture: ComponentFixture<unknown>, json: unknown): string[] {
    const own = new Set(values(load(json)));
    const onlyEnglish = new Set(values(load(enJson)).filter((text) => !own.has(text)));

    return shown(fixture).filter((text) => onlyEnglish.has(text) || /^(success|failed|notes|password|N\/A)$/i.test(text));
}

const stored = {
    message: "stored",
    success: true,
    type: "notes",
    ipfs: {
        cid: "bafy",
        date_pinned: "2026-12-16T15:30:00",
        id: "1",
        pinned: true,
        publicData: { category: "qa.zelf_notes", keyOwner: "qa.zelf", timestamp: "2026-12-16T15:30:00", title: "x", website: "a.com" },
        saved: true,
        size: 120,
        url: "https://example.com",
    },
    walrus: { blobId: "b", success: true },
    zelfProof: "proof",
    zelfProofQRCode: "data:,",
};

describe("Pass screens in the selected language", () => {
    let result: Record<string, unknown>;

    beforeEach(() => {
        result = stored;

        TestBed.configureTestingModule({
            imports: [
                TranslocoTestingModule.forRoot({
                    langs: { en: load(enJson), es: load(esJson), kr: load(krJson) } as any,
                    preloadLangs: true,
                    translocoConfig: { availableLangs: ["en", "es", "kr"], defaultLang: "es", reRenderOnLangChange: true },
                }),
            ],
            providers: [
                provideNoopAnimations(),
                {
                    provide: ActivatedRoute,
                    useValue: { snapshot: { paramMap: convertToParamMap({ id: "new" }), queryParamMap: convertToParamMap({}) } },
                },
                { provide: AutofillDataService, useValue: { urlInfo$: new Subject() } },
                { provide: ChromeService, useValue: {} },
                { provide: DataPassingService, useValue: { clearAll: async () => undefined, getData: () => null, getResult: () => result } },
                { provide: HttpWrapperService, useValue: {} },
                { provide: MatBottomSheet, useValue: {} },
                { provide: MatSnackBar, useValue: {} },
                { provide: Router, useValue: { events: new Subject(), navigate: () => undefined, url: "/" } },
                { provide: WalletService, useValue: { getFirstWalletFromStorage: async () => ({ hasPassword: true, name: "qa.zelf" }) } },
                { provide: ZelfKeysDataService, useValue: { clearCache: async () => undefined } },
                { provide: ZelfKeysPlanLimitCoordinator, useValue: {} },
            ],
        });
        TestBed.overrideComponent(PasswordFormComponent, {
            add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
            remove: { imports: [ZelfKeysPlanUsageComponent] },
        });
    });

    async function render<T>(component: new (...args: any[]) => T): Promise<ComponentFixture<T>> {
        const fixture = TestBed.createComponent(component);

        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        return fixture;
    }

    function switchTo(lang: string, fixture: ComponentFixture<unknown>): void {
        TestBed.inject(TranslocoService).setActiveLang(lang);
        fixture.detectChanges();
    }

    it("translates the password generator and follows a language change", async () => {
        const fixture = await render(PasswordFormComponent);

        fixture.componentInstance.showPasswordGenerator = true;
        fixture.detectChanges();

        expect(shown(fixture)).toContain("Generar");
        expect(shown(fixture)).toContain("Mezcla de letras, números y símbolos");
        expect(englishLeft(fixture, esJson)).toEqual([]);

        switchTo("kr", fixture);

        expect(shown(fixture)).toContain("생성");
        expect(shown(fixture)).toContain("웹사이트 URL *");
        expect(shown(fixture)).not.toContain("Generar");
        expect(englishLeft(fixture, krJson)).toEqual([]);
    });

    const results: [string, new (...args: any[]) => unknown, string, string][] = [
        ["password", ZelfKeysPasswordResultComponent, "¡Contraseña guardada correctamente!", "비밀번호가 저장되었습니다!"],
        ["note", ZelfKeysNoteResultComponent, "¡Nota Almacenada Exitosamente!", "노트가 성공적으로 저장되었습니다!"],
        ["card", ZelfKeysPaymentCardResultComponent, "¡Tarjeta de Pago Creada Exitosamente!", "결제 카드가 성공적으로 생성되었습니다!"],
    ];

    for (const [name, component, spanish, korean] of results) {
        it(`translates the ${name} confirmation and follows a language change`, async () => {
            const fixture = await render(component);

            expect(shown(fixture)).toContain(spanish);
            expect(shown(fixture).some((text) => text.includes("16 dic 2026"))).toBeTrue();
            expect(englishLeft(fixture, esJson)).toEqual([]);

            switchTo("kr", fixture);

            expect(shown(fixture)).toContain(korean);
            expect(shown(fixture).some((text) => text.endsWith("120 바이트"))).toBeTrue();
            expect(shown(fixture).some((text) => text.includes("2026. 12. 16."))).toBeTrue();
            expect(englishLeft(fixture, krJson)).toEqual([]);
        });
    }
});
