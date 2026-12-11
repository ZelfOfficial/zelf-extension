import { loadFaceModels } from "./face-models";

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
