declare module 'virtual:docloop/data' {
  import type { DocloopSnapshot } from './integration.js';
  export const snapshot: DocloopSnapshot;
  export default snapshot;
}
