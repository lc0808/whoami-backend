import type { Scheduler } from "../../src/infra/Scheduler.js";

/** Agendador manual: os testes disparam as tarefas com `fire`, sem tempo real. */
export class FakeScheduler implements Scheduler {
  private tasks = new Map<string, { ms: number; fn: () => void }>();

  schedule(key: string, ms: number, fn: () => void): void {
    this.tasks.set(key, { ms, fn });
  }

  cancel(key: string): void {
    this.tasks.delete(key);
  }

  cancelAll(): void {
    this.tasks.clear();
  }

  /** Indica se há tarefa agendada com a chave. */
  has(key: string): boolean {
    return this.tasks.has(key);
  }

  /** Executa a tarefa agendada como se o prazo tivesse vencido. */
  fire(key: string): void {
    const task = this.tasks.get(key);
    if (!task) throw new Error(`No task scheduled for ${key}`);
    this.tasks.delete(key);
    task.fn();
  }

  /** Lista as chaves agendadas. */
  keys(): string[] {
    return [...this.tasks.keys()];
  }
}
