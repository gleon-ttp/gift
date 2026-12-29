/** ECS minimale e tipizzato: entità = id, componenti = dati, sistemi = logica. */
export type EntityId = number & { readonly __brand: 'EntityId' };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ComponentClass<T> = new (...args: any[]) => T;

/** `fixed` gira a passo costante (fisica, regole), `frame` una volta per fotogramma (grafica, UI). */
export type Stage = 'fixed' | 'frame';

export interface System {
  readonly stage: Stage;
  readonly priority: number;
  update(world: World, dt: number): void;
}

export class World {
  private nextId = 0;
  private readonly stores = new Map<ComponentClass<unknown>, Map<EntityId, unknown>>();
  private readonly systems: Record<Stage, System[]> = { fixed: [], frame: [] };

  create(...components: object[]): EntityId {
    const id = this.nextId++ as EntityId;
    for (const c of components) this.add(id, c);
    return id;
  }

  add(entity: EntityId, component: object): void {
    const type = component.constructor as ComponentClass<unknown>;
    let store = this.stores.get(type);
    if (!store) this.stores.set(type, (store = new Map()));
    store.set(entity, component);
  }

  get<T>(entity: EntityId, type: ComponentClass<T>): T {
    const c = this.stores.get(type)?.get(entity);
    if (!c) throw new Error(`Componente ${type.name} assente sull'entità ${entity}`);
    return c as T;
  }

  /** Itera senza allocare array: i mondi di questo gioco hanno poche entità e query semplici. */
  each<T>(type: ComponentClass<T>): IterableIterator<[EntityId, T]> {
    const store = (this.stores.get(type) ?? new Map()) as Map<EntityId, T>;
    return store.entries();
  }

  addSystem(system: System): void {
    const list = this.systems[system.stage];
    list.push(system);
    list.sort((a, b) => a.priority - b.priority);
  }

  run(stage: Stage, dt: number): void {
    for (const s of this.systems[stage]) s.update(this, dt);
  }
}
