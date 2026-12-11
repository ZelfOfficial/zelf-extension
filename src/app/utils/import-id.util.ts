/**
 * One id per import, the same in every request of it: with it the server accepts the same face
 * capture in each request of that import, and in no other one (zelf-extension#209). Without it the
 * second request is refused as `face_replay_detected`. Server format: `[A-Za-z0-9_-]{8,64}`.
 */
export function newImportId(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(16));

    return `imp_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}
