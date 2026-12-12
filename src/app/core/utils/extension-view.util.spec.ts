import { decryptsInPlace, isToolbarPopupView, resolveDecryptsInPlace } from "./extension-view.util";

describe("extension-view.util", () => {
    describe("decryptsInPlace", () => {
        it("captures the face in the toolbar popup", () => {
            expect(decryptsInPlace({ isPopout: true, isSidePanel: false })).toBeTrue();
        });

        it("captures the face in a full tab instead of opening the toolbar popup (#155)", () => {
            expect(decryptsInPlace({ isPopout: false, isSidePanel: false })).toBeTrue();
        });

        it("keeps handing the capture to the toolbar popup from the side panel", () => {
            expect(decryptsInPlace({ isPopout: false, isSidePanel: true })).toBeFalse();
        });
    });

    describe("resolveDecryptsInPlace", () => {
        it("waits for the view kind before deciding", async () => {
            const view = { isPopout: false, isSidePanel: false, whenViewKnown: jasmine.createSpy("whenViewKnown") };
            view.whenViewKnown.and.callFake(async () => {
                view.isSidePanel = true;
            });

            await expectAsync(resolveDecryptsInPlace(view)).toBeResolvedTo(false);
            expect(view.whenViewKnown).toHaveBeenCalledTimes(1);
        });
    });

    describe("isToolbarPopupView", () => {
        let savedChrome: unknown;

        beforeEach(() => {
            savedChrome = (window as any).chrome;
        });

        afterEach(() => {
            (window as any).chrome = savedChrome;
        });

        it("is true only for the window the browser lists as the popup", () => {
            const popupWindow = {} as Window;
            const getViews = jasmine.createSpy("getViews").and.returnValue([popupWindow]);
            (window as any).chrome = { extension: { getViews } };

            expect(isToolbarPopupView(popupWindow)).toBeTrue();
            expect(isToolbarPopupView({} as Window)).toBeFalse();
            expect(getViews).toHaveBeenCalledWith({ type: "popup" });
        });

        it("is false outside the extension", () => {
            (window as any).chrome = undefined;

            expect(isToolbarPopupView({} as Window)).toBeFalse();
        });

        it("is false when the browser throws", () => {
            (window as any).chrome = { extension: { getViews: () => { throw new Error("no views"); } } };

            expect(isToolbarPopupView({} as Window)).toBeFalse();
        });
    });
});
