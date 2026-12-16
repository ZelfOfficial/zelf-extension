import { overlayText, watchOverlayLanguage } from "../../../content-scripts/autofill/services/overlay-i18n";

describe("password menu on web pages", () => {
    const original = (window as any).chrome?.storage;
    let notify: (changes: Record<string, { newValue: unknown }>, area: string) => void;

    function watch(currentLanguage: unknown): Promise<void> {
        (window as any).chrome = (window as any).chrome || {};
        (window as any).chrome.storage = {
            local: { get: () => Promise.resolve({ currentLanguage }) },
            onChanged: { addListener: (listener: typeof notify) => (notify = listener) },
        };
        watchOverlayLanguage();

        return Promise.resolve().then(() => undefined);
    }

    afterEach(async () => {
        await watch("en");
        (window as any).chrome.storage = original;
    });

    it("uses the language selected in the extension", async () => {
        await watch("es");

        expect(overlayText("create")).toBe("Crear nueva contraseña");
        expect(overlayText("noCredentials")).toBe("No se encontraron credenciales");
    });

    it("follows a language change without reloading the page", async () => {
        await watch("es");
        notify({ currentLanguage: { newValue: "fr" } }, "local");

        expect(overlayText("create")).toBe("Créer un mot de passe");
    });

    it("uses English when no language is stored or it is unknown", async () => {
        await watch(undefined);
        expect(overlayText("create")).toBe("Create new password");
        await watch("xx");
        expect(overlayText("create")).toBe("Create new password");
    });
});
