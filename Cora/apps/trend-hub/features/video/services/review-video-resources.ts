/** One explicit read/player per mounted review. Closing invalidates late responses and releases owned blobs. */
export class ReviewVideoResources {
  private pending: AbortController | null = null;
  private url = '';
  constructor(
    private allowed: () => boolean,
    private releasePlayer: () => void,
    private urls: Pick<typeof URL, 'createObjectURL' | 'revokeObjectURL'> = URL
  ) {}
  begin() {
    if (!this.allowed() || this.pending) return null;
    const token = new AbortController();
    this.pending = token;
    return token;
  }
  current(token: AbortController) {
    return this.allowed() && this.pending === token && !token.signal.aborted;
  }
  finish(token: AbortController) {
    if (this.pending !== token) return false;
    this.pending = null;
    return this.allowed() && !token.signal.aborted;
  }
  preview(token: AbortController, bytes: ArrayBuffer) {
    if (!this.current(token)) return null;
    this.dropPlayer();
    this.url = this.urls.createObjectURL(new Blob([bytes], { type: 'video/mp4' }));
    return this.url;
  }
  private dropPlayer() {
    this.releasePlayer();
    if (this.url) this.urls.revokeObjectURL(this.url);
    this.url = '';
  }
  clear() {
    this.pending?.abort();
    this.pending = null;
    this.dropPlayer();
  }
}
