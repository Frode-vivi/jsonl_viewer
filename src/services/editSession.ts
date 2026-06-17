import type { EditPayload } from "../types";

export class EditSessionStore {
  private readonly sessions = new Map<number, EditPayload>();

  set(payload: EditPayload) {
    this.sessions.set(payload.lineNumber, payload);
  }

  get(lineNumber: number): EditPayload | undefined {
    return this.sessions.get(lineNumber);
  }

  delete(lineNumber: number) {
    this.sessions.delete(lineNumber);
  }

  clear() {
    this.sessions.clear();
  }
}
