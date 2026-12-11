/** The part of tf.js that decides where the face models run. */
export interface FaceBackendEngine {
    ready(): Promise<unknown>;
    setBackend(name: string): Promise<boolean>;
}

/**
 * WebGL first, then CPU (slow, but it works without a GPU).
 * WASM is left out on purpose: the build ships no .wasm files, and without WebGL tf.js hangs looking for them (#232).
 */
export const FACE_BACKENDS: readonly string[] = ["webgl", "cpu"];

/**
 * Load the face models on the first backend that can run them.
 * Returns that backend, or null when none could, so the screen can say so instead of waiting forever.
 */
export async function loadFaceModels(engine: FaceBackendEngine, load: () => Promise<unknown>): Promise<string | null> {
    for (const backend of FACE_BACKENDS) {
        try {
            if (!(await engine.setBackend(backend))) continue;

            await engine.ready();
            await load();

            return backend;
        } catch (error) {
            console.error(`Face models could not load on ${backend}:`, error);
        }
    }

    return null;
}
