/**
 * Lazy loading of the native `sharp` module.
 */

type SharpModule = typeof import('sharp').default;
let sharpModulePromise: Promise<SharpModule> | undefined;

/**
 * Loads `sharp` lazily so the gallery can appear before native image processing starts.
 *
 * @returns The `sharp` image processing factory.
 */
export async function getSharp(): Promise<SharpModule> {
  if (!sharpModulePromise) {
    sharpModulePromise = import('sharp').then((module) => module.default);
  }

  return sharpModulePromise;
}
