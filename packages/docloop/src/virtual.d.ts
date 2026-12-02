declare module 'virtual:docloop/data' {
  import type { DocloopSnapshot } from './integration.js';
  export const snapshot: DocloopSnapshot;
  export default snapshot;
}

declare module 'picomatch' {
  interface PicomatchOptions {
    dot?: boolean;
    nocase?: boolean;
    nobrace?: boolean;
  }
  function picomatch(
    glob: string | readonly string[],
    options?: PicomatchOptions,
  ): (input: string) => boolean;
  namespace picomatch {
    function isMatch(
      input: string,
      patterns: string | readonly string[],
      options?: PicomatchOptions,
    ): boolean;
  }
  export = picomatch;
}
