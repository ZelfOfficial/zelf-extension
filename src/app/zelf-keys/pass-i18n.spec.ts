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

type Words = Record<"password" | "note" | "card", RegExp>;

/** Languages offered in the app, with the word each one uses for a password, a note, and a card. */
const LANGUAGES: Record<string, { json: unknown; words: Words }> = {
    ar: { json: ar, words: { password: /كلم(ة|ات) (ال)?مرور/, note: /ملاحظ/, card: /بطاق/ } },
    br: { json: br, words: { password: /senha/i, note: /nota/i, card: /cart[ãõ]/i } },
    cn: { json: cn, words: { password: /密码/, note: /笔记/, card: /卡/ } },
    en: { json: en, words: { password: /password/i, note: /note/i, card: /card/i } },
    es: { json: es, words: { password: /contraseña/i, note: /nota/i, card: /tarjeta/i } },
    fr: { json: fr, words: { password: /mots? de passe/i, note: /note/i, card: /carte/i } },
    in: { json: hi, words: { password: /पासवर्ड/, note: /नोट/, card: /कार्ड/ } },
    ja: { json: ja, words: { password: /パスワード/, note: /ノート/, card: /カード/ } },
    kr: { json: kr, words: { password: /비밀번호/, note: /노트/, card: /카드/ } },
    ph: { json: ph, words: { password: /password/i, note: /note/i, card: /card/i } },
    ru: { json: ru, words: { password: /парол/i, note: /заметк/i, card: /карт/i } },
};

const ABOUT: Record<keyof Words, string[]> = {
    password: [
        "billing.passwords.detail.decrypt.button",
        "billing.passwords.detail.error.load_failed",
        "billing.passwords.detail.error.title",
        "billing.passwords.detail.info.title",
        "billing.passwords.form.buttons.save",
        "billing.passwords.form.password.label",
        "billing.passwords.form.title",
        "password_result.actions.add_another",
        "password_result.actions.back_to_passwords",
        "password_result.sections.details.title",
        "zelf_keys.biometrics_bottom_sheet.instructions.password",
        "zelf_keys.data_types.password",
        "zelf_keys.password_result.status.error_message",
        "zelf_keys.password_result.status.error_title",
        "zelf_keys.password_result.status.success_message",
        "zelf_keys.password_result.status.success_title",
    ],
    note: [
        "billing.notes.detail.decrypt.button",
        "billing.notes.detail.error.load_failed",
        "billing.notes.detail.error.title",
        "billing.notes.detail.info.title",
        "billing.notes.form.buttons.create",
        "billing.notes.form.buttons.update",
        "billing.notes.form.content.label",
        "billing.notes.form.title.add",
        "billing.notes.form.title_field.label",
        "zelf_keys.biometrics_bottom_sheet.instructions.note",
        "zelf_keys.data_types.note",
        "zelf_keys.note_result.actions.add_another",
        "zelf_keys.note_result.sections.details.title",
        "zelf_keys.note_result.status.error_title",
        "zelf_keys.note_result.status.success_message",
        "zelf_keys.note_result.status.success_title",
    ],
    card: [
        "billing.payment_cards.form.buttons.create",
        "billing.payment_cards.form.title.add",
        "zelf_keys.biometrics_bottom_sheet.instructions.payment_card",
        "zelf_keys.data_types.payment_card",
        "zelf_keys.payment_card_result.actions.add_another",
        "zelf_keys.payment_card_result.error.title",
        "zelf_keys.payment_card_result.success.title",
    ],
};

/** Texts that name no record type, so a password, note, or card word in them comes from another text. */
const NEUTRAL = [
    "billing.notes.detail.decrypted.title",
    "billing.notes.detail.zelfproof.title",
    "billing.notes.form.folder.label",
    "billing.notes.form.folder.placeholder",
    "billing.passwords.detail.decrypted.title",
    "billing.passwords.form.folder.label",
    "billing.passwords.form.folder.placeholder",
    "billing.passwords.form.website.label",
    "password_result.sections.ipfs.title",
    "password_result.sections.next_steps.title",
    "password_result.sections.nft.title",
    "password_result.sections.walrus.title",
    "password_result.sections.zelfproof.title",
    "zelf_keys.note_result.sections.details.labels.title",
    "zelf_keys.note_result.sections.ipfs.title",
    "zelf_keys.note_result.sections.next_steps.title",
    "zelf_keys.note_result.sections.nft.title",
    "zelf_keys.note_result.sections.walrus.title",
    "zelf_keys.note_result.sections.zelfproof.title",
    "zelf_keys.payment_card_result.image.title",
    "zelf_keys.payment_card_result.ipfs.title",
    "zelf_keys.payment_card_result.nft.title",
    "zelf_keys.payment_card_result.walrus.title",
    "zelf_keys.payment_card_result.zelfproof.title",
    "zelf_keys.payment_cards.decrypted.title",
    "zelf_keys.payment_cards.zelfproof.title",
];

const FORM_LABELS = {
    "billing.notes.form": ["title_field.label", "content.label", "folder.label", "master_password.label"],
    "billing.passwords.form": ["website.label", "email.label", "password.label", "folder.label", "master_password.label"],
};

const SCOPES = ["billing.notes.", "billing.passwords.", "billing.payment_cards.", "password_result.", "zelf_keys."];

/** Copy that was English in other languages. Product names and loanwords are not listed. */
const TRANSLATED = [
    "billing.passwords.form.generator.",
    "billing.payment_cards.form.card_holder.errors.",
    "errors.ERR_MISSING_PASSWORD",
    "errors.incorrect_passphrase",
    "errors.unknown_error",
    "errors.user_cancelled_decryption",
    "password_result.sections.ipfs.status.",
    "password_result.sections.next_steps.",
    "password_result.sections.walrus.status.",
    "liveness.center_your_face",
    "liveness.center_your_face_subtitle",
    "liveness.get_closer",
    "liveness.get_closer_subtitle",
    "zelf_keys.biometrics.errors.look_at_camera",
    "zelf_keys.biometrics.errors.no_face_detected",
    "zelf_keys.vault.export_decrypting_progress",
    "zelf_keys.vault.export_decrypting_start",
    "zelf_keys.vault.export_more_lines",
    "zelf_keys.vault.import_errors.invalid_json",
    "zelf_keys.vault.import_errors.missing_columns",
    "zelf_keys.vault.import_errors.no_rows",
    "zelf_keys.vault.import_item_failed",
    "zelf_keys.vault.import_pasted_text",
    "zelf_keys.vault.importing_progress",
    "zelf_keys.vault.importing_start",
];

function flatten(value: unknown, prefix = "", out: Record<string, string> = {}): Record<string, string> {
    for (const [key, child] of Object.entries((value || {}) as Record<string, unknown>)) {
        if (key === "default") flatten(child, prefix, out);
        else if (child && typeof child === "object") flatten(child, `${prefix}${key}.`, out);
        else if (typeof child === "string") out[`${prefix}${key}`] = child;
    }

    return out;
}

const placeholders = (text: string): string[] => (text.match(/{{.*?}}/g) || []).map((item) => item.replace(/\s/g, "")).sort();

describe("Pass texts in every language of the app", () => {
    const english = flatten(en);
    const scoped = Object.keys(english).filter((key) => SCOPES.some((scope) => key.startsWith(scope)));

    for (const [lang, { json, words }] of Object.entries(LANGUAGES)) {
        const texts = flatten(json);

        it(`has every Pass text with the same placeholders (${lang})`, () => {
            expect(scoped.length).toBeGreaterThan(500);

            for (const key of scoped) {
                expect((texts[key] || "").trim())
                    .withContext(`${lang} ${key}`)
                    .not.toBe("");
                expect(placeholders(texts[key] || ""))
                    .withContext(`${lang} ${key}`)
                    .toEqual(placeholders(english[key]));
            }
        });

        it(`names the right kind of record (${lang})`, () => {
            for (const kind of Object.keys(ABOUT) as (keyof Words)[]) {
                const others = (Object.keys(ABOUT) as (keyof Words)[]).filter((other) => other !== kind);

                for (const key of ABOUT[kind]) {
                    expect(texts[key]).withContext(`${lang} ${key}`).toMatch(words[kind]);
                    for (const other of others) expect(texts[key]).withContext(`${lang} ${key}`).not.toMatch(words[other]);
                }
            }

            for (const key of NEUTRAL) {
                for (const word of Object.values(words)) expect(texts[key]).withContext(`${lang} ${key}`).not.toMatch(word);
            }
        });

        it(`gives each form field its own label (${lang})`, () => {
            for (const [form, fields] of Object.entries(FORM_LABELS)) {
                const labels = fields.map((field) => texts[`${form}.${field}`]);

                expect(new Set(labels).size)
                    .withContext(`${lang} ${form}: ${labels.join(" | ")}`)
                    .toBe(labels.length);
            }
        });

        if (lang === "en") continue;

        it(`does not fall back to English (${lang})`, () => {
            const keys = Object.keys(english).filter((key) => TRANSLATED.some((scope) => key.startsWith(scope)));

            expect(keys.length).toBeGreaterThan(30);
            for (const key of keys) expect(texts[key]).withContext(`${lang} ${key}`).not.toBe(english[key]);
        });
    }
});
