import type { HarnessDiagnostic, PipelineEvent } from "@zerostory/schema";
import type { ServerWebSocket } from "bun";

export interface WsClientData {
  authenticated: boolean;
}

export class RunEventHub {
  private readonly clients = new Set<ServerWebSocket<WsClientData>>();
  private readonly history: PipelineEvent[] = [];

  addClient(ws: ServerWebSocket<WsClientData>): void {
    this.clients.add(ws);
    for (const ev of this.history) {
      ws.send(JSON.stringify(ev));
    }
  }

  removeClient(ws: ServerWebSocket<WsClientData>): void {
    this.clients.delete(ws);
  }

  clearHistory(): void {
    this.history.length = 0;
  }

  getRecentDiagnostics(): HarnessDiagnostic[] {
    const out: HarnessDiagnostic[] = [];
    for (const ev of this.history) {
      if (ev.type === "diagnostic") {
        out.push(ev.diagnostic);
      }
    }
    return out;
  }

  broadcast(event: PipelineEvent): void {
    if (event.type !== "llm_stream") {
      this.history.push(event);
      if (this.history.length > 500) {
        this.history.shift();
      }
    }
    const frame = JSON.stringify(event);
    for (const client of this.clients) {
      try {
        client.send(frame);
      } catch {
        this.clients.delete(client);
      }
    }
  }
}
