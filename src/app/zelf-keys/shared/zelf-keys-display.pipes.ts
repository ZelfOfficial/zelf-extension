import { Pipe, PipeTransform } from "@angular/core";
import { TranslocoService } from "@jsverse/transloco";
import { dateLocale } from "../plan-limits/zelf-id-my-plan";

const TYPE_KEYS: Record<string, string> = {
    card: "payment_card",
    credit_card: "payment_card",
    note: "note",
    notes: "note",
    password: "password",
    passwords: "password",
    payment_card: "payment_card",
    payment_cards: "payment_card",
};

/**
 * Date in the language selected in the app. Angular's DatePipe always prints English here because the app
 * registers no locale, and `Intl` without a locale follows the browser, not the app.
 */
export function formatZelfKeysDate(
    value: number | string | Date | null | undefined,
    lang: string,
    options: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "medium" }
): string {
    if (!value) return "";

    const date = new Date(value);

    return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat(dateLocale(lang), options).format(date);
}

/** Translation key for a stored record type or category ("notes", "name.zelf_credit_card"), or null when unknown. */
export function zelfKeysTypeKey(type: string | null | undefined): string | null {
    const raw = String(type || "")
        .trim()
        .toLowerCase()
        .replace(/-/g, "_");
    const match = Object.keys(TYPE_KEYS).find((key) => raw === key || raw.endsWith(`_${key}`));

    return match ? `zelf_keys.data_types.${TYPE_KEYS[match]}` : null;
}

// The pipes are impure so the text follows a language change without reloading, like the transloco pipe.

@Pipe({ name: "zelfKeysDate", pure: false, standalone: true })
export class ZelfKeysDatePipe implements PipeTransform {
    constructor(private _transloco: TranslocoService) {}

    transform(value: number | string | Date | null | undefined): string {
        return formatZelfKeysDate(value, this._transloco.getActiveLang()) || this._transloco.translate("zelf_keys.vault.na");
    }
}

@Pipe({ name: "zelfKeysType", pure: false, standalone: true })
export class ZelfKeysTypePipe implements PipeTransform {
    constructor(private _transloco: TranslocoService) {}

    transform(type: string | null | undefined): string {
        const key = zelfKeysTypeKey(type);

        if (key) return this._transloco.translate(key);

        return type && type !== "N/A" ? type : this._transloco.translate("zelf_keys.vault.na");
    }
}

/** Shows the translated "not available" text instead of the "N/A" the components use as an empty value. */
@Pipe({ name: "zelfKeysValue", pure: false, standalone: true })
export class ZelfKeysValuePipe implements PipeTransform {
    constructor(private _transloco: TranslocoService) {}

    transform(value: string | null | undefined): string {
        return value && value !== "N/A" ? value : this._transloco.translate("zelf_keys.vault.na");
    }
}
