/** Agenda tarefas por chave; agendar com a mesma chave substitui a anterior. */
export interface Scheduler {
  schedule(key: string, ms: number, fn: () => void): void;
  cancel(key: string): void;
  cancelAll(): void;
  has(key: string): boolean;
}

/** Implementação com `setTimeout` real, usada em produção. */
export class TimeoutScheduler implements Scheduler {
  private timers = new Map<string, NodeJS.Timeout>();

  schedule(key: string, ms: number, fn: () => void): void {
    this.cancel(key);
    const timer = setTimeout(() => {
      this.timers.delete(key);
      fn();
    }, ms);
    timer.unref();
    this.timers.set(key, timer);
  }

  cancel(key: string): void {
    const timer = this.timers.get(key);
    if (timer) clearTimeout(timer);
    this.timers.delete(key);
  }

  cancelAll(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
  }

  has(key: string): boolean {
    return this.timers.has(key);
  }
}
