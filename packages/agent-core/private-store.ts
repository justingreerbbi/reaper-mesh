/** Where one app keeps its private message keys and what goes with them (D73), locations (D76) and reactions (D84). */
export type StoreSection = 'keys' | 'messages' | 'traffic' | 'locations' | 'reactions';
/** Reading and writing throw rather than lose or expose anything. */
export interface PrivateStore {
  readonly unlocked: boolean;
  read(section: StoreSection): unknown;
  write(section: StoreSection, value: unknown): void;
}
