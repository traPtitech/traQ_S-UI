export interface EntityOwner<Id> {
  add(id: Id): void
  delete(id: Id): void
  dispose(): void
}

export const createEntityCache = <Id, Entity>(
  entities: Map<Id, Entity>,
  maxInactive: number
) => {
  const references = new Map<Id, number>()
  const inactive = new Set<Id>()

  const invalidate = (id: Id) => {
    inactive.delete(id)
    entities.delete(id)
  }

  // 最後の利用が終わった順に並べ、回収時に利用中の要素を走査せずに済むようにする。
  const markInactive = (id: Id) => {
    inactive.add(id)
    if (inactive.size <= maxInactive) return

    const oldest = inactive.values().next()
    if (!oldest.done) invalidate(oldest.value)
  }

  const set = (id: Id, value: Entity) => {
    entities.set(id, value)
    if (!references.has(id)) markInactive(id)
  }

  const createOwner = (): EntityOwner<Id> => {
    const held = new Set<Id>()
    let disposed = false

    const add = (id: Id) => {
      if (disposed || held.has(id)) return

      held.add(id)
      inactive.delete(id)
      references.set(id, (references.get(id) ?? 0) + 1)
    }

    const release = (id: Id) => {
      if (!held.delete(id)) return

      const count = references.get(id)
      if (count && count > 1) {
        references.set(id, count - 1)
        return
      }

      references.delete(id)
      if (entities.has(id)) markInactive(id)
    }

    const dispose = () => {
      disposed = true
      for (const id of held) release(id)
    }

    return { add, delete: release, dispose }
  }

  return { set, invalidate, createOwner }
}
