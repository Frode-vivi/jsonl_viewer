export interface VirtualWindowRequest {
  centerLine: number;
  before: number;
  after: number;
}

export class VirtualListController {
  private lastRequestedLine = 1;
  private lastRequestTime = 0;
  private scrollFrame?: number;
  private suppressScrollUntil = 0;

  constructor(
    private readonly scroller: HTMLElement,
    private readonly requestWindow: (request: VirtualWindowRequest) => void
  ) {}

  attach() {
    this.scroller.addEventListener("scroll", () => {
      if (this.scrollFrame !== undefined) {
        return;
      }
      this.scrollFrame = requestAnimationFrame(() => {
        this.scrollFrame = undefined;
        this.maybeRequestMoreRows();
      });
    });
  }

  reset(lineNumber: number) {
    this.lastRequestedLine = Math.max(1, lineNumber);
    this.lastRequestTime = 0;
    this.suppressScrollUntil = performance.now() + 250;
    this.scroller.scrollTop = 0;
  }

  private maybeRequestMoreRows() {
    if (performance.now() < this.suppressScrollUntil) {
      return;
    }

    const canScroll = this.scroller.scrollHeight > this.scroller.clientHeight + 240;
    if (!canScroll) {
      return;
    }

    const nearBottom = this.scroller.scrollTop + this.scroller.clientHeight >= this.scroller.scrollHeight - 240;
    if (!nearBottom) {
      return;
    }

    const now = performance.now();
    if (now - this.lastRequestTime < 120) {
      return;
    }

    this.lastRequestTime = now;
    this.lastRequestedLine += 100;
    this.requestWindow({ centerLine: this.lastRequestedLine, before: 40, after: 160 });
  }
}
