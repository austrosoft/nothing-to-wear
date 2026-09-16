/**
 * Types for the optional AGPL-3.0 cutout dependency.
 *
 * The package is meant to be removable — that is the documented first step
 * before hosting Clother for anyone else (see LICENSING.md). `turbopackOptional`
 * on the import in `src/lib/vision/model-cutout.ts` stops the BUNDLER
 * complaining when it is gone, but `next build` also runs `tsc`, which failed
 * with TS2307 and so the removal still left a broken build.
 *
 * Declaring the surface we actually use resolves that without suppressing
 * anything: the type checker is satisfied whether or not the package is
 * installed, and the call stays type-checked either way. `@ts-ignore` would
 * also silence it, but it turns off checking on that line and this repo's
 * eslint bans it; `@ts-expect-error` is worse still, because it errors on every
 * build where the package IS present.
 *
 * This doubles as the contract a permissively licensed replacement has to meet.
 */
declare module "@imgly/background-removal-node" {
  export function removeBackground(
    source: Blob,
    config?: { output?: { format?: string } },
  ): Promise<Blob>;
}
