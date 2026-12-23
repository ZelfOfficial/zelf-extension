import { Injectable } from "@angular/core";

import { ChromeService } from "app/chrome.service";
import { RewardsService } from "app/services/rewards.service";
import { startGuideOwnerKey } from "./start-guide";

export const START_GUIDE_COLLAPSED_KEY = "startGuideCollapsed";
export const START_GUIDE_DAILY_CLAIMED_KEY = "startGuideDailyRewardClaimed";

/**
 * What the «Empieza aquí» guide remembers in the extension, as on Android.
 * The backend only says whether the wheel was spun in the last 24 h (`alreadyClaimedToday`),
 * so the first time it is seen spun the step stays done for good on that Zelf ID.
 * Collapsed or open applies to every Zelf ID.
 */
@Injectable({ providedIn: "root" })
export class StartGuideStoreService {
    /** Zelf IDs whose wheel was already asked about in this session. */
    private readonly _wheelChecked = new Set<string>();

    constructor(
        private readonly _chromeService: ChromeService,
        private readonly _rewardsService: RewardsService
    ) {}

    async isCollapsed(): Promise<boolean> {
        const value = await this._chromeService.getItem(START_GUIDE_COLLAPSED_KEY);

        return value === true || value === "true";
    }

    async setCollapsed(collapsed: boolean): Promise<void> {
        await this._chromeService.setItem(START_GUIDE_COLLAPSED_KEY, collapsed);
    }

    async isDailyRewardClaimed(owner: string): Promise<boolean> {
        if (!owner) return false;

        const claimed = await this._readClaimed();

        return claimed[owner] === true;
    }

    async markDailyRewardClaimed(owner: string): Promise<void> {
        if (!owner) return;

        const claimed = await this._readClaimed();
        if (claimed[owner] === true) return;

        await this._chromeService.setItem(START_GUIDE_DAILY_CLAIMED_KEY, { ...claimed, [owner]: true });
    }

    /**
     * Asks once per Zelf ID and session whether the wheel was already spun.
     * @returns true when it was (the step is now stored as done).
     */
    async checkWheelOnce(tagName: string, domain: string): Promise<boolean> {
        const owner = startGuideOwnerKey(tagName, domain);
        if (!owner || this._wheelChecked.has(owner)) return false;

        this._wheelChecked.add(owner);

        try {
            const wheel = await this._rewardsService.getRouletteWheel(tagName, domain);
            if (wheel?.alreadyClaimedToday !== true) return false;

            await this.markDailyRewardClaimed(owner);

            return true;
        } catch {
            // Offline or rewards down: the step stays pending; the wheel screen marks it when it loads.
            return false;
        }
    }

    private async _readClaimed(): Promise<Record<string, boolean>> {
        let value: unknown = await this._chromeService.getItem(START_GUIDE_DAILY_CLAIMED_KEY);

        if (typeof value === "string" && value) {
            try {
                value = JSON.parse(value);
            } catch {
                value = null;
            }
        }

        return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, boolean>) : {};
    }
}
