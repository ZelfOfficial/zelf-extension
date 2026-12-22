import { ZelfKeysDataService } from "./zelf-keys-data.service";

describe("ZelfKeysDataService vault list session", () => {
    function setup(options: { hold?: boolean; list: (category: string) => Promise<unknown> }) {
        const calls: string[] = [];
        let hold = options.hold ?? false;
        const list = jasmine.createSpy("list").and.callFake(async (category: string) => {
            calls.push(`list:${category}`);
            return options.list(category);
        });
        const reauthenticateSession = jasmine.createSpy("reauthenticateSession").and.callFake(async () => {
            calls.push("reauth");
            hold = false;
            return "new-token";
        });
        const ensureAccessTokenForCurrentWallet = jasmine.createSpy("ensure").and.callFake(async () => {
            calls.push("ensure");
            return "verified-token";
        });
        const service = new ZelfKeysDataService(
            {
                ensureAccessTokenForCurrentWallet,
                reauthenticateSession,
                releaseVerifiedSession: () => {
                    hold = false;
                },
                get keepingVerifiedSession() {
                    return hold;
                },
                jwtMatchesCurrentWallet: () => false,
                getJwtSessionTag: () => ({ tagName: "alice.zelf", domain: "zelf" }),
            } as any,
            {
                removeItemSession: async () => undefined,
                getItemSession: async () => null,
                setItemSession: async () => undefined,
            } as any,
            {
                getCurrentWallet: async () => ({ fullTagName: "alice.zelf", publicData: { tagName: "alice.zelf" } }),
            } as any,
            { list } as any
        );

        return {
            service,
            calls,
            reauthenticateSession,
            list,
            setHold: (value: boolean) => {
                hold = value;
            },
        };
    }

    it("does not mint a session between unlock and the first list", async () => {
        const { service, calls, reauthenticateSession } = setup({
            hold: true,
            list: async () => ({ data: [{ id: "1" }] }),
        });

        const data = await service.load(true, "after-unlock");

        expect(reauthenticateSession).not.toHaveBeenCalled();
        expect(calls[0]).toBe("ensure");
        expect(calls[1]).toBe("list:password");
        expect(data.passwords.length).toBe(1);
        expect(service.needsReverify).toBeFalse();
    });

    it("retries the list once after recreating the session", async () => {
        let attempt = 0;
        const { service, reauthenticateSession } = setup({
            hold: true,
            list: async () => {
                attempt += 1;
                if (attempt <= 3) throw { status: 401 };

                return { data: [{ id: "1" }] };
            },
        });

        const data = await service.load(true, "after-unlock");

        expect(reauthenticateSession).toHaveBeenCalledTimes(1);
        expect(data.passwords.length).toBe(1);
        expect(service.needsReverify).toBeFalse();
    });

    it("asks the owner to re-verify instead of publishing an empty vault", async () => {
        const { service, reauthenticateSession } = setup({
            hold: true,
            list: async () => {
                throw { status: 403 };
            },
        });

        const data = await service.load(true, "after-unlock");

        expect(reauthenticateSession).toHaveBeenCalledTimes(1);
        expect(data.passwords).toEqual([]);
        expect(service.data).toBeNull();
        expect(service.needsReverify).toBeTrue();
    });

    it("keeps the locked vault when the session is not verified and does not list again", async () => {
        const { service, reauthenticateSession, list, setHold } = setup({
            hold: true,
            list: async () => {
                throw { status: 403, error: { message: "ERR_SESSION_NOT_VERIFIED", code: "Forbidden" } };
            },
        });

        const data = await service.load(true, "vault-enter");

        expect(reauthenticateSession).not.toHaveBeenCalled();
        expect(data.passwords).toEqual([]);
        expect(service.data).toBeNull();
        expect(service.needsReverify).toBeTrue();

        setHold(false);
        list.calls.reset();
        await service.load(false, "vault-poll");

        expect(list).not.toHaveBeenCalled();
        expect(service.needsReverify).toBeTrue();
        expect(service.data).toBeNull();
    });
});

describe("ZelfKeysDataService background refresh (#155, #209)", () => {
    function setup(passwordsByRound: Array<unknown[] | "fail">) {
        let round = 0;
        const list = jasmine.createSpy("list").and.callFake(async (category: string) => {
            if (category !== "password") return { data: [] };
            const rows = passwordsByRound[Math.min(round++, passwordsByRound.length - 1)];
            if (rows === "fail") throw { status: 500 };
            return { data: rows };
        });
        const service = new ZelfKeysDataService(
            {
                ensureAccessTokenForCurrentWallet: async () => "token",
                reauthenticateSession: async () => "token",
                releaseVerifiedSession: () => undefined,
                keepingVerifiedSession: false,
                jwtMatchesCurrentWallet: () => true,
                getJwtSessionTag: () => ({ tagName: "alice.zelf", domain: "zelf" }),
            } as any,
            {
                removeItemSession: async () => undefined,
                getItemSession: async () => null,
                setItemSession: async () => undefined,
            } as any,
            {
                getCurrentWallet: async () => ({ fullTagName: "alice.zelf", publicData: { tagName: "alice.zelf" } }),
            } as any,
            { list } as any
        );
        const loadingValues: boolean[] = [];
        service.loading$.subscribe((value) => loadingValues.push(value));

        return { service, list, loadingValues };
    }

    it("lists again in the background when the list is old, without a spinner", async () => {
        const { service, list, loadingValues } = setup([[], [{ id: "from-phone" }]]);
        await service.ensureLoadedForCurrentWallet({ reason: "vault-enter" });
        expect(service.data?.passwords.length).toBe(0);
        loadingValues.length = 0;
        list.calls.reset();

        await service.revalidate("vault-enter", 0);

        expect(list).toHaveBeenCalledWith("password");
        expect(service.data?.passwords.map((p: any) => p.id)).toEqual(["from-phone"]);
        expect(loadingValues).not.toContain(true);
    });

    it("does not list again while the list is fresh", async () => {
        const { service, list } = setup([[{ id: "1" }]]);
        await service.ensureLoadedForCurrentWallet({ reason: "vault-enter" });
        list.calls.reset();

        await service.revalidate("vault-enter");

        expect(list).not.toHaveBeenCalled();
    });

    it("keeps the list on screen when the background refresh fails", async () => {
        const { service } = setup([[{ id: "1" }], "fail"]);
        await service.ensureLoadedForCurrentWallet({ reason: "vault-enter" });

        await service.revalidate("vault-enter", 0);

        expect(service.data?.passwords.map((p: any) => p.id)).toEqual(["1"]);
        expect(service.error).toBeNull();
        expect(service.needsReverify).toBeFalse();
    });

    it("lists from the server again after the cache is cleared", async () => {
        const { service, list } = setup([[], [{ id: "after-face" }]]);
        await service.ensureLoadedForCurrentWallet({ reason: "vault-enter" });
        await service.clearCache();
        list.calls.reset();

        await service.ensureLoadedForCurrentWallet({ reason: "vault-enter" });

        expect(list).toHaveBeenCalledWith("password");
        expect(service.data?.passwords.map((p: any) => p.id)).toEqual(["after-face"]);
    });
});
