const STORAGE_PREFIX = "streamlocal:room-session:";

/**
 * Keeps the participant JWT in tab-scoped storage. Unlike cookies,
 * sessionStorage is not shared between tabs, so an invite opened in a second
 * tab joins as a new participant while refreshing the same tab restores it.
 */
export default class SessionStore {
  public read(roomId: string): string | null {
    try {
      return window.sessionStorage.getItem(this.key(roomId));
    } catch {
      return null;
    }
  }

  public write(roomId: string, token: string): void {
    try {
      window.sessionStorage.setItem(this.key(roomId), token);
    } catch {
      // Storage can be unavailable in private modes; the in-memory request
      // still works for the current page.
    }
  }

  public clear(roomId: string): void {
    try {
      window.sessionStorage.removeItem(this.key(roomId));
    } catch {
      // Ignore unavailable storage.
    }
  }

  private key(roomId: string): string {
    return `${STORAGE_PREFIX}${roomId}`;
  }
}
