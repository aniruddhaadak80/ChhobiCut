declare module '@jitsi/rnnoise-wasm/dist/rnnoise.js' {
  export interface RnnoiseModule {
    HEAPF32: Float32Array
    _malloc(bytes: number): number
    _free(ptr: number): void
    _rnnoise_create(model?: number): number
    _rnnoise_destroy(state: number): void
    /** Denoise one 480-sample frame (16-bit scale floats); returns voice probability 0..1. */
    _rnnoise_process_frame(state: number, out: number, input: number): number
  }
  const createRNNWasmModule: (opts?: { locateFile?: (path: string) => string; wasmBinary?: ArrayBuffer | Uint8Array }) => Promise<RnnoiseModule>
  export default createRNNWasmModule
}
