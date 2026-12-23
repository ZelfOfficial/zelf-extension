import { START_GUIDE_COLLAPSED_KEY, START_GUIDE_DAILY_CLAIMED_KEY, StartGuideStoreService } from "./start-guide-store.service";

describe("StartGuideStoreService (#150)", () => {
    function setup(wheel: () => Promise<any> = async () => ({ alreadyClaimedToday: false })) {
        const storage: Record<string, unknown> = {};
        const chrome = {
            getItem: jasmine.createSpy("getItem").and.callFake(async (key: string) => storage[key]),
            setItem: jasmine.createSpy("setItem").and.callFake(async (key: string, value: unknown) => {
                storage[key] = value;
            }),
        };
        const rewards = { getRouletteWheel: jasmine.createSpy("getRouletteWheel").and.callFake(wheel) };
        const store = new StartGuideStoreService(chrome as any, rewards as any);

        return { store, storage, rewards };
    }

    it("is open until folded, and remembers the fold", async () => {
        const { store, storage } = setup();

        expect(await store.isCollapsed()).toBeFalse();

        await store.setCollapsed(true);

        expect(storage[START_GUIDE_COLLAPSED_KEY]).toBe(true);
        expect(await store.isCollapsed()).toBeTrue();
    });

    it("stores the wheel step per Zelf ID", async () => {
        const { store, storage } = setup();

        await store.markDailyRewardClaimed("alice.zelf");

        expect(await store.isDailyRewardClaimed("alice.zelf")).toBeTrue();
        expect(await store.isDailyRewardClaimed("bob.zelf")).toBeFalse();
        expect(storage[START_GUIDE_DAILY_CLAIMED_KEY]).toEqual({ "alice.zelf": true });

        await store.markDailyRewardClaimed("bob.zelf");

        expect(storage[START_GUIDE_DAILY_CLAIMED_KEY]).toEqual({ "alice.zelf": true, "bob.zelf": true });
    });

    it("reads the map when web storage hands it back as a string", async () => {
        const { store, storage } = setup();
        storage[START_GUIDE_DAILY_CLAIMED_KEY] = JSON.stringify({ "alice.zelf": true });

        expect(await store.isDailyRewardClaimed("alice.zelf")).toBeTrue();
    });

    it("ignores a missing Zelf ID", async () => {
        const { store, storage } = setup();

        await store.markDailyRewardClaimed("");

        expect(await store.isDailyRewardClaimed("")).toBeFalse();
        expect(storage[START_GUIDE_DAILY_CLAIMED_KEY]).toBeUndefined();
    });

    it("asks about the wheel once per Zelf ID and session, and stores a spin", async () => {
        const { store, rewards } = setup(async () => ({ alreadyClaimedToday: true }));

        expect(await store.checkWheelOnce("Alice", "zelf")).toBeTrue();
        expect(await store.checkWheelOnce("alice", "zelf")).toBeFalse();
        expect(rewards.getRouletteWheel).toHaveBeenCalledTimes(1);
        expect(rewards.getRouletteWheel).toHaveBeenCalledWith("Alice", "zelf");
        expect(await store.isDailyRewardClaimed("alice.zelf")).toBeTrue();
    });

    it("leaves the step pending when the wheel was not spun or the call fails", async () => {
        const notSpun = setup(async () => ({ alreadyClaimedToday: false }));
        expect(await notSpun.store.checkWheelOnce("alice", "zelf")).toBeFalse();
        expect(await notSpun.store.isDailyRewardClaimed("alice.zelf")).toBeFalse();

        const failing = setup(async () => {
            throw new Error("offline");
        });
        expect(await failing.store.checkWheelOnce("alice", "zelf")).toBeFalse();
        expect(await failing.store.isDailyRewardClaimed("alice.zelf")).toBeFalse();
    });
});
