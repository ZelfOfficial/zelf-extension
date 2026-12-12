import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { TranslocoTestingModule } from "@jsverse/transloco";

import { HomeStartGuideComponent } from "./home-start-guide.component";
import { buildStartGuideState } from "./start-guide";

const EN = {
    home_hub: {
        start_here_title: "Start here",
        start_here_subtitle: "Complete the starting guide and earn $ZNS",
        start_here_progress_a11y: "{{ completed }} of {{ total }} steps completed",
        start_here_expand: "Show steps",
        start_here_collapse: "Hide steps",
        start_here_step_daily_reward: "Claim your daily reward of $ZNS",
        start_here_step_free_nft: "Claim a Free NFT",
        start_here_step_password: "Save a Password",
        start_here_step_2fa: "Save a 2FA",
        start_here_step_done: "Done",
    },
    rewards: { coming_soon: "Coming soon" },
};

describe("HomeStartGuideComponent (#150)", () => {
    let fixture: ComponentFixture<HomeStartGuideComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [
                HomeStartGuideComponent,
                TranslocoTestingModule.forRoot({
                    langs: { en: EN },
                    translocoConfig: { availableLangs: ["en"], defaultLang: "en" },
                    preloadLangs: true,
                }),
            ],
            providers: [provideRouter([])],
        }).compileComponents();

        fixture = TestBed.createComponent(HomeStartGuideComponent);
    });

    function render(input: Partial<Parameters<typeof buildStartGuideState>[0]> = {}): HTMLElement {
        fixture.componentRef.setInput("state", buildStartGuideState({ dailyRewardDone: false, passwords: 0, twoFa: 0, collapsed: false, ...input }));
        fixture.detectChanges();

        return fixture.nativeElement as HTMLElement;
    }

    it("shows the title, the n/4 ring and the four steps", () => {
        const el = render({ dailyRewardDone: true, passwords: 1 });

        expect(el.querySelector(".start-guide__title")?.textContent?.trim()).toBe("Start here");
        expect(el.querySelector(".start-guide__ring-label")?.textContent?.trim()).toBe("2/4");
        expect(el.querySelector(".start-guide__ring")?.getAttribute("aria-label")).toBe("2 of 4 steps completed");
        expect(Array.from(el.querySelectorAll(".start-guide__label")).map((node) => node.textContent?.trim())).toEqual([
            "Claim your daily reward of $ZNS",
            "Claim a Free NFT",
            "Save a Password",
            "Save a 2FA",
        ]);
        expect(el.querySelectorAll(".start-guide__step--done").length).toBe(2);
    });

    it("links each step to its screen; the NFT is not a link and says coming soon", () => {
        const el = render();
        const links = Array.from(el.querySelectorAll<HTMLAnchorElement>("a.start-guide__card"));

        expect(links.map((link) => link.getAttribute("data-step"))).toEqual(["daily-reward", "password", "two-fa"]);
        expect(links.map((link) => link.getAttribute("href"))).toEqual(["/rewards/daily", "/zelf-keys", "/zelf-authenticator"]);

        const nft = el.querySelector('[data-step="free-nft"]');
        expect(nft?.tagName).toBe("DIV");
        expect(nft?.getAttribute("aria-disabled")).toBe("true");
        expect(nft?.querySelector(".start-guide__soon")?.textContent?.trim()).toBe("Coming soon");
    });

    it("hides the steps when collapsed and emits toggle from the header", () => {
        const el = render({ collapsed: true });
        const toggled = jasmine.createSpy("toggle");
        fixture.componentInstance.toggle.subscribe(toggled);

        expect(el.querySelector(".start-guide__steps")).toBeNull();
        expect(el.querySelector(".start-guide__header")?.getAttribute("aria-expanded")).toBe("false");
        expect(el.querySelector(".start-guide__header")?.getAttribute("title")).toBe("Show steps");

        (el.querySelector(".start-guide__header") as HTMLButtonElement).click();

        expect(toggled).toHaveBeenCalledTimes(1);
    });

    it("draws the ring arc in proportion to the progress", () => {
        render({ dailyRewardDone: true, passwords: 1, twoFa: 1 });
        const component = fixture.componentInstance;

        expect(component.ringOffset).toBeCloseTo(component.ringCircumference * 0.25, 5);

        render();
        expect(fixture.nativeElement.querySelector(".start-guide__ring-value")).toBeNull();
    });
});
