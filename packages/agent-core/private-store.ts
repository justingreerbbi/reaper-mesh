/** Where one app keeps its private message keys and what goes with them (D73). */
export type StoreSection = 'keys' | 'messages' | 'traffic';
/** Reading and writing throw rather than lose or expose anything. */
export interface PrivateStore {
  readonly unlocked: boolean;
  read(section: StoreSection): unknown;
  write(section: StoreSection, value: unknown): void;
}
