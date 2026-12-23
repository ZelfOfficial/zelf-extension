/** Where this extension page is running. */
export interface ExtensionViewKind {
    isPopout: boolean;
    isSidePanel: boolean;
}

/**
 * Decrypting a Zelf Keys item asks for the face. The toolbar popup and a full tab run that capture on
 * the same screen. Only the side panel still hands it to the toolbar popup.
 */
export function decryptsInPlace(view: ExtensionViewKind): boolean {
    return view.isPopout || !view.isSidePanel;
}

/** True when this page is the toolbar popup (not a tab or the side panel). */
export function isToolbarPopupView(currentWindow: Window = window): boolean {
    const extensionApi = typeof chrome !== "undefined" ? chrome.extension : undefined;

    if (!extensionApi?.getViews) return false;

    try {
        return extensionApi.getViews({ type: "popup" }).includes(currentWindow);
    } catch {
        return false;
    }
}

/** Waits until the page knows where it runs, then applies {@link decryptsInPlace}. */
export async function resolveDecryptsInPlace(view: ExtensionViewKind & { whenViewKnown(): Promise<void> }): Promise<boolean> {
    await view.whenViewKnown();

    return decryptsInPlace(view);
}
