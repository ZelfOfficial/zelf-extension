/** The part of tf.js that decides where the face models run. */
export interface FaceBackendEngine {
    ready(): Promise<unknown>;
    setBackend(name: string): Promise<boolean>;
    /** tf.js flags. Optional so a test engine can leave it out. */
    env?(): FaceEngineFlags;
}

export interface FaceEngineFlags {
    set(flag: string, value: boolean): void;
}

/** The part of tf.js the shader warm-up needs. */
export interface FaceWarmUpEngine {
    getBackend(): string;
    env(): FaceEngineFlags;
    backend(): { checkCompileCompletionAsync?(): Promise<unknown>; getUniformLocations?(): void };
}

/**
 * WebGL first, then CPU (slow, but it works without a GPU).
 * WASM is left out on purpose: the build ships no .wasm files, and without WebGL tf.js hangs looking for them (#232).
 */
export const FACE_BACKENDS: readonly string[] = ["webgl", "cpu"];

/**
 * Set before the first model runs.
 * Shapes as uniforms: one shader per operation instead of one per input size,
 * so the first detection compiles about half as many shaders (#228, #242).
 */
export const FACE_ENGINE_FLAGS: Readonly<Record<string, boolean>> = { WEBGL_USE_SHAPES_UNIFORMS: true };

function applyFaceEngineFlags(engine: FaceBackendEngine): void {
    const env = engine.env?.();
    if (!env) return;

    for (const [flag, value] of Object.entries(FACE_ENGINE_FLAGS)) {
        try {
            env.set(flag, value);
        } catch (error) {
            console.error(`Face engine flag ${flag} could not be set:`, error);
        }
    }
}

/**
 * Load the face models on the first backend that can run them.
 * Returns that backend, or null when none could, so the screen can say so instead of waiting forever.
 */
export async function loadFaceModels(engine: FaceBackendEngine, load: () => Promise<unknown>): Promise<string | null> {
    applyFaceEngineFlags(engine);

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

/**
 * Compile the WebGL shaders before a capture screen needs them (#228, #242).
 *
 * Without this, the first detection compiles about 100 shaders one at a time and the page waits for each one:
 * the screen and the camera preview freeze, close to a minute on slower Windows laptops.
 * 1. Compile-only pass: the shaders are queued and the GPU compiles them in parallel while the page keeps running.
 * 2. One real pass whose outputs are read with `await data()`, so the GPU finishes its first-draw work
 *    without the page waiting on it.
 *
 * `pass(compileOnly)` runs both models once on blank input; when compileOnly is false it also awaits their outputs.
 * Only WebGL compiles shaders, so on any other backend this does nothing.
 */
export async function warmUpFaceModels(engine: FaceWarmUpEngine, pass: (compileOnly: boolean) => Promise<void>): Promise<void> {
    if (engine.getBackend() !== "webgl") return;

    const backend = engine.backend();

    engine.env().set("ENGINE_COMPILE_ONLY", true);

    try {
        await pass(true);
    } finally {
        // Shaders built in compile-only mode have no uniform locations yet.
        // Fill them in even when the pass failed, or the next real detection would run them half-built.
        engine.env().set("ENGINE_COMPILE_ONLY", false);
        await backend.checkCompileCompletionAsync?.();
        backend.getUniformLocations?.();
    }

    await pass(false);
}
