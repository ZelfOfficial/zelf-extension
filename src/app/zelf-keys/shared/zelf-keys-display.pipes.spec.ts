import { formatZelfKeysDate, ZelfKeysDatePipe, zelfKeysTypeKey, ZelfKeysTypePipe, ZelfKeysValuePipe } from "./zelf-keys-display.pipes";

describe("Zelf Keys display pipes", () => {
    const date = "2026-12-16T15:30:00";
    let lang = "es";
    const transloco = { getActiveLang: () => lang, translate: (key: string) => `${lang}:${key}` } as any;

    beforeEach(() => (lang = "es"));

    it("formats dates in the app language, not in English", () => {
        expect(formatZelfKeysDate(date, "es", { dateStyle: "medium" })).toBe("16 dic 2026");
        expect(formatZelfKeysDate(date, "br", { dateStyle: "medium" })).toContain("dez");
        expect(formatZelfKeysDate(date, "cn", { dateStyle: "medium" })).toContain("年");
        expect(formatZelfKeysDate(date, "en", { dateStyle: "medium" })).toBe("Dec 16, 2026");
    });

    it("keeps unreadable dates and returns nothing for empty ones", () => {
        expect(formatZelfKeysDate("yesterday", "es")).toBe("yesterday");
        expect(formatZelfKeysDate(null, "es")).toBe("");
    });

    it("follows a language change", () => {
        const pipe = new ZelfKeysDatePipe(transloco);

        expect(pipe.transform(date)).toContain("dic");
        lang = "fr";
        expect(pipe.transform(date)).toContain("déc");
        expect(pipe.transform("")).toBe("fr:zelf_keys.vault.na");
    });

    it("maps stored types and categories to a translated name", () => {
        expect(zelfKeysTypeKey("notes")).toBe("zelf_keys.data_types.note");
        expect(zelfKeysTypeKey("password")).toBe("zelf_keys.data_types.password");
        expect(zelfKeysTypeKey("credit_card")).toBe("zelf_keys.data_types.payment_card");
        expect(zelfKeysTypeKey("payment-card")).toBe("zelf_keys.data_types.payment_card");
        expect(zelfKeysTypeKey("andres.zelf_notes")).toBe("zelf_keys.data_types.note");
        expect(zelfKeysTypeKey("contact")).toBeNull();
    });

    it("shows unknown types as they are and empty values translated", () => {
        expect(new ZelfKeysTypePipe(transloco).transform("contact")).toBe("contact");
        expect(new ZelfKeysTypePipe(transloco).transform("N/A")).toBe("es:zelf_keys.vault.na");
        expect(new ZelfKeysValuePipe(transloco).transform("N/A")).toBe("es:zelf_keys.vault.na");
        expect(new ZelfKeysValuePipe(transloco).transform("Trabajo")).toBe("Trabajo");
    });
});
