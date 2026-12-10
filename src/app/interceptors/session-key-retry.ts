/**
 * One attempt, then a single repeat after a 412 encryption_key_didnt_match.
 * The interceptor refreshes the session public key and rethrows; the repeat
 * must encrypt again from plaintext still held by this call. It must not
 * read a vault, a stored face, or any other cache that outlives the request.
 */
export function isEncryptionKeyMismatch(error: unknown): boolean {
    const status = (error as { status?: number })?.status;
    const body = (error as { error?: { message?: string } })?.error;
    const message = String(body?.message || (error as { message?: string })?.message || "");

    return status === 412 && message.includes("encryption_key_didnt_match");
}

export async function sendWithSessionKeyRetry<T>(attempt: () => Promise<T>): Promise<T> {
    try {
        return await attempt();
    } catch (error) {
        if (!isEncryptionKeyMismatch(error)) throw error;

        return attempt();
    }
}
