import { parseTagExpiry } from "@shared/utils/tag-expiry";
import { Buffer } from "buffer";
import jsQR from "jsqr";

/** Where a Zelf ID QR goes once we know the state of the name printed on it (#42). */
export type ImportQrRoute = "link" | "registered" | "grace";

export interface ImportQrCurrentRecord {
    available?: boolean;
    ethAddress?: string;
    publicData?: {
        ethAddress?: string;
        expiresAt?: string;
        isInGracePeriod?: boolean;
        isExpired?: boolean;
    };
}

/**
 * - The QR's name was released, or someone else holds it now → link the QR's wallet to the name just chosen.
 * - The same wallet still holds it and it is active → sign in to it (the backend refuses a recovery: ERR_ZELF_ID_STILL_ACTIVE).
 * - The same wallet holds it but it is in grace or expired → renew it (the backend finds the proof still on record).
 */
export function resolveImportQrRoute(
    previewEthAddress: string,
    current: ImportQrCurrentRecord | null | undefined,
    now: Date = new Date()
): ImportQrRoute {
    if (!current || current.available) return "link";

    const currentEthAddress = String(current.publicData?.ethAddress || current.ethAddress || "").toLowerCase();
    const qrEthAddress = String(previewEthAddress || "").toLowerCase();

    if (!currentEthAddress || !qrEthAddress || currentEthAddress !== qrEthAddress) return "link";

    const expiresAt = current.publicData?.expiresAt ? parseTagExpiry(current.publicData.expiresAt).getTime() : NaN;
    const expired = Number.isFinite(expiresAt) && expiresAt < now.getTime();

    if (current.publicData?.isInGracePeriod || current.publicData?.isExpired || expired) return "grace";

    return "registered";
}

/** Same encoding as the Find page: the QR's binary payload is the zelfProof, sent as base64. */
export function zelfProofFromQrBytes(bytes: ArrayLike<number> | null | undefined): string {
    if (!bytes || !bytes.length) return "";

    return Buffer.from(Array.from(bytes, (byte) => byte & 0xff)).toString("base64");
}

/** Reads the QR in an image data URL. Empty string when there is no readable QR (the caller then asks the backend). */
export function decodeZelfProofFromImage(dataUrl: string): Promise<string> {
    return new Promise((resolve) => {
        const img = new Image();

        img.onload = () => {
            try {
                const canvas = document.createElement("canvas");
                const context = canvas.getContext("2d");

                if (!context || !img.width || !img.height) return resolve("");

                canvas.width = img.width;
                canvas.height = img.height;
                context.drawImage(img, 0, 0, img.width, img.height);

                const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
                const code = jsQR(imageData.data, imageData.width, imageData.height, { inversionAttempts: "attemptBoth" });

                resolve(zelfProofFromQrBytes(code?.binaryData));
            } catch (error) {
                console.error(error);
                resolve("");
            }
        };

        img.onerror = () => resolve("");
        img.src = dataUrl;
    });
}
