import { FACE_ENGINE_FLAGS, loadFaceModels, warmUpFaceModels } from "./face-models";

describe("loadFaceModels (#232)", () => {
    function engine(supported: Record<string, boolean | Error>) {
        const asked: string[] = [];

        return {
            asked,
            ready: async () => undefined,
            setBackend: async (name: string) => {
                asked.push(name);

                const answer = supported[name];
                if (answer instanceof Error) throw answer;

                return answer === true;
            },
        };
    }

    beforeEach(() => spyOn(console, "error"));

    it("uses WebGL when it is available and does not try anything else", async () => {
        const tf = engine({ webgl: true, cpu: true });
        const load = jasmine.createSpy("load").and.resolveTo();

        expect(await loadFaceModels(tf, load)).toBe("webgl");
        expect(tf.asked).toEqual(["webgl"]);
        expect(load).toHaveBeenCalledTimes(1);
    });

    it("falls back to CPU without WebGL, and never asks for WASM", async () => {
        const tf = engine({ webgl: false, cpu: true });

        expect(await loadFaceModels(tf, async () => undefined)).toBe("cpu");
        expect(tf.asked).toEqual(["webgl", "cpu"]);
    });

    it("falls back to CPU when starting WebGL throws", async () => {
        const tf = engine({ webgl: new Error("WebGL is not supported on this device"), cpu: true });

        expect(await loadFaceModels(tf, async () => undefined)).toBe("cpu");
    });

    it("tries CPU when the models cannot load on WebGL", async () => {
        const tf = engine({ webgl: true, cpu: true });
        const load = jasmine.createSpy("load").and.returnValues(Promise.reject(new Error("context lost")), Promise.resolve());

        expect(await loadFaceModels(tf, load)).toBe("cpu");
        expect(load).toHaveBeenCalledTimes(2);
    });

    it("answers null when no backend starts, and does not load the models", async () => {
        const load = jasmine.createSpy("load").and.resolveTo();

        expect(await loadFaceModels(engine({ webgl: false, cpu: false }), load)).toBeNull();
        expect(load).not.toHaveBeenCalled();
    });

    it("answers null when the model files cannot be read", async () => {
        const tf = engine({ webgl: true, cpu: true });

        expect(await loadFaceModels(tf, () => Promise.reject(new Error("404")))).toBeNull();
    });
});

describe("face engine flags (#228, #242)", () => {
    it("asks for shapes as uniforms before any backend starts", async () => {
        const order: string[] = [];
        const tf = {
            env: () => ({ set: (flag: string, value: boolean) => order.push(`${flag}=${value}`) }),
            ready: async () => undefined,
            setBackend: async (name: string) => {
                order.push(`backend:${name}`);
                return true;
            },
        };

        await loadFaceModels(tf, async () => undefined);

        expect(FACE_ENGINE_FLAGS).toEqual({ WEBGL_USE_SHAPES_UNIFORMS: true });
        expect(order).toEqual(["WEBGL_USE_SHAPES_UNIFORMS=true", "backend:webgl"]);
    });

    it("still loads when a flag cannot be set", async () => {
        spyOn(console, "error");
        const tf = {
            env: () => ({
                set: () => {
                    throw new Error("unknown flag");
                },
            }),
            ready: async () => undefined,
            setBackend: async () => true,
        };

        expect(await loadFaceModels(tf, async () => undefined)).toBe("webgl");
    });
});

describe("warmUpFaceModels (#228, #242)", () => {
    function engine(backendName: string, options: { failCompile?: boolean } = {}) {
        const log: string[] = [];
        const flags: Record<string, boolean> = {};

        return {
            log,
            flags,
            getBackend: () => backendName,
            env: () => ({
                set: (flag: string, value: boolean) => {
                    flags[flag] = value;
                    log.push(`${flag}=${value}`);
                },
            }),
            backend: () => ({
                checkCompileCompletionAsync: async () => {
                    log.push("checkCompile");
                    if (options.failCompile) throw new Error("shader failed");
                },
                getUniformLocations: () => log.push("uniforms"),
            }),
        };
    }

    it("compiles in parallel first, then runs one real pass with compile-only off", async () => {
        const tf = engine("webgl");
        const pass = jasmine.createSpy("pass").and.callFake(async (compileOnly: boolean) => {
            tf.log.push(`pass:${compileOnly}:${tf.flags["ENGINE_COMPILE_ONLY"]}`);
        });

        await warmUpFaceModels(tf, pass);

        expect(tf.log).toEqual([
            "ENGINE_COMPILE_ONLY=true",
            "pass:true:true",
            "ENGINE_COMPILE_ONLY=false",
            "checkCompile",
            "uniforms",
            "pass:false:false",
        ]);
    });

    it("does nothing on CPU, where there are no shaders", async () => {
        const tf = engine("cpu");
        const pass = jasmine.createSpy("pass").and.resolveTo();

        await warmUpFaceModels(tf, pass);

        expect(pass).not.toHaveBeenCalled();
        expect(tf.log).toEqual([]);
    });

    it("turns compile-only off and finishes the shaders when the compile pass fails", async () => {
        const tf = engine("webgl");
        const pass = jasmine.createSpy("pass").and.callFake(async (compileOnly: boolean) => {
            if (compileOnly) throw new Error("out of memory");
        });

        await expectAsync(warmUpFaceModels(tf, pass)).toBeRejectedWithError("out of memory");

        expect(tf.flags["ENGINE_COMPILE_ONLY"]).toBeFalse();
        expect(tf.log).toContain("uniforms");
        expect(pass).toHaveBeenCalledTimes(1);
    });

    it("leaves compile-only off when a shader does not compile", async () => {
        const tf = engine("webgl", { failCompile: true });

        await expectAsync(warmUpFaceModels(tf, async () => undefined)).toBeRejectedWithError("shader failed");

        expect(tf.flags["ENGINE_COMPILE_ONLY"]).toBeFalse();
    });
});
