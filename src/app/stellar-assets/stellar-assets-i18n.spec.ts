import * as ar from "../../assets/i18n/ar.json";
import * as br from "../../assets/i18n/br.json";
import * as cn from "../../assets/i18n/cn.json";
import * as en from "../../assets/i18n/en.json";
import * as es from "../../assets/i18n/es.json";
import * as fr from "../../assets/i18n/fr.json";
import * as hi from "../../assets/i18n/in.json";
import * as ja from "../../assets/i18n/ja.json";
import * as kr from "../../assets/i18n/kr.json";
import * as ph from "../../assets/i18n/ph.json";
import * as ru from "../../assets/i18n/ru.json";
import * as th from "../../assets/i18n/th.json";
import * as ur from "../../assets/i18n/ur.json";

const LANGUAGES: Record<string, any> = { ar, br, cn, en, es, fr, in: hi, ja, kr, ph, ru, th, ur };

const TRUSTLINE_ERROR_KEYS = [
    "stellar_trustline_account_not_funded",
    "stellar_trustline_exists",
    "stellar_trustline_has_balance",
    "stellar_trustline_invalid_code",
    "stellar_trustline_invalid_issuer",
    "stellar_trustline_missing",
    "stellar_trustline_no_issuer",
    "stellar_trustline_reserve",
    "stellar_trustline_wrong_account",
];

/** JSON modules come in as namespaces; read through `default` when the bundler provides it. */
const data = (m: any): any => (m && m.default) || m;

const placeholders = (s: string) => (s.match(/\{\{ \w+ \}\}/g) || []).sort();

/** #147: every language ships the Stellar assets screen and its errors, with the same placeholders as English. */
describe("Stellar assets translations (#147)", () => {
    const base = data(LANGUAGES["en"]).stellar_assets as Record<string, string>;

    it("English defines the screen copy", () => {
        expect(Object.keys(base).length).toBeGreaterThan(20);
    });

    for (const [lang, mod] of Object.entries(LANGUAGES)) {
        const json = data(mod);

        it(`${lang}: has every key with matching placeholders`, () => {
            const screen = (json.stellar_assets || {}) as Record<string, string>;

            for (const [key, value] of Object.entries(base)) {
                expect(typeof screen[key])
                    .withContext(`${lang} stellar_assets.${key}`)
                    .toBe("string");
                expect((screen[key] || "").trim().length)
                    .withContext(`${lang} stellar_assets.${key}`)
                    .toBeGreaterThan(0);
                expect(placeholders(screen[key] || ""))
                    .withContext(`${lang} stellar_assets.${key}`)
                    .toEqual(placeholders(value));
            }

            for (const key of TRUSTLINE_ERROR_KEYS) {
                expect((json.errors?.[key] || "").trim().length)
                    .withContext(`${lang} errors.${key}`)
                    .toBeGreaterThan(0);
            }
        });
    }
});
