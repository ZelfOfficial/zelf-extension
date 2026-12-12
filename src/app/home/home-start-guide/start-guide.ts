/**
 * «Empieza aquí» del Home (#150), igual que en Android 3.19.84 (231) e iOS 2.20.68 (97).
 * Cuatro pasos; cada uno lleva a hacerlo. Solo el primero (la ruleta) da $ZNS.
 *
 * «Reclama un NFT gratis» todavía no existe en las apps, la extensión ni el backend: sale como
 * «Próximamente», no se puede tocar ni completar, así que el progreso llega hasta 3/4.
 */
export type StartGuideStepId = "daily-reward" | "free-nft" | "password" | "two-fa";

export interface StartGuideStepDef {
    id: StartGuideStepId;
    titleKey: string;
    /** Material symbol. */
    icon: string;
    /** Where tapping the step goes. Null when the step can't be tapped. */
    route: string | null;
    comingSoon: boolean;
}

export const START_GUIDE_STEPS: readonly StartGuideStepDef[] = [
    { id: "daily-reward", titleKey: "home_hub.start_here_step_daily_reward", icon: "toll", route: "/rewards/daily", comingSoon: false },
    { id: "free-nft", titleKey: "home_hub.start_here_step_free_nft", icon: "token", route: null, comingSoon: true },
    { id: "password", titleKey: "home_hub.start_here_step_password", icon: "key", route: "/zelf-keys", comingSoon: false },
    { id: "two-fa", titleKey: "home_hub.start_here_step_2fa", icon: "shield", route: "/zelf-authenticator", comingSoon: false },
];

export interface StartGuideInput {
    dailyRewardDone: boolean;
    /** Passwords saved on this Zelf ID. Unknown (null) counts as pending. */
    passwords: number | null | undefined;
    /** 2FA codes saved on this Zelf ID. Unknown (null) counts as pending. */
    twoFa: number | null | undefined;
    collapsed: boolean;
}

export interface StartGuideStepView extends StartGuideStepDef {
    done: boolean;
    /** Rail segment above the check is orange up to the last done step. */
    lineAbove: boolean;
    /** Rail segment below the check; null under the last step (no line). */
    lineBelow: boolean | null;
}

export interface StartGuideState {
    steps: StartGuideStepView[];
    completed: number;
    total: number;
    collapsed: boolean;
}

function isStepDone(id: StartGuideStepId, input: StartGuideInput): boolean {
    switch (id) {
        case "daily-reward":
            return input.dailyRewardDone === true;
        case "password":
            return (input.passwords ?? 0) > 0;
        case "two-fa":
            return (input.twoFa ?? 0) > 0;
        default:
            return false;
    }
}

export function buildStartGuideState(input: StartGuideInput): StartGuideState {
    const done = START_GUIDE_STEPS.map((step) => isStepDone(step.id, input));
    // The rail is orange all the way to the last done step, as in Figma; the NFT step
    // (coming soon) does not break it even though it never completes.
    const lastDone = done.lastIndexOf(true);
    const lastIndex = START_GUIDE_STEPS.length - 1;

    const steps = START_GUIDE_STEPS.map((step, index) => ({
        ...step,
        done: done[index],
        lineAbove: index <= lastDone,
        lineBelow: index === lastIndex ? null : index < lastDone,
    }));

    return {
        steps,
        completed: done.filter(Boolean).length,
        total: steps.length,
        collapsed: input.collapsed,
    };
}

/** Same Zelf ID key as Android: `tagname.domain`, lowercase. Empty when there is no tag name. */
export function startGuideOwnerKey(tagName: string | null | undefined, domain: string | null | undefined): string {
    const tag = `${tagName ?? ""}`.trim().toLowerCase();
    if (!tag) return "";

    const zone = `${domain ?? ""}`.trim().toLowerCase() || "zelf";

    return `${tag}.${zone}`;
}
