// Pure deterministic mergers for combining card-generated entries with remaining hand-written tables.

export function assertNoCardTableOverlap(
  tableName: string,
  cardKeys: readonly string[],
  handwrittenKeys: readonly string[]
): void {
  const cardSet = new Set(cardKeys)
  for (const key of handwrittenKeys) {
    if (cardSet.has(key)) {
      throw new Error(
        `Tool/entry "${key}" appears in both tool cards and hand-written table "${tableName}".`
      )
    }
  }
}

export function mergeOrderedItems<T>(options: {
  tableName: string
  generated: readonly T[]
  handwritten: readonly T[]
  getKey: (item: T) => string
  insertBefore?: Readonly<Record<string, string>>
  allowSharedGeneratedKeys?: boolean
  valuesEqual?: (left: T, right: T) => boolean
}): readonly T[] {
  const {
    tableName,
    generated,
    handwritten,
    getKey,
    insertBefore = {},
    allowSharedGeneratedKeys = false,
    valuesEqual = (left, right) => left === right
  } = options
  const dedupedGenerated: T[] = []
  const seenGenerated = new Map<string, T>()
  for (const item of generated) {
    const key = getKey(item)
    const prev = seenGenerated.get(key)
    if (prev !== undefined) {
      if (!allowSharedGeneratedKeys) {
        throw new Error(`Duplicate card-generated entry "${key}" in table "${tableName}".`)
      }
      if (!valuesEqual(prev, item)) {
        throw new Error(
          `Conflicting card-generated values for "${key}" in table "${tableName}".`
        )
      }
      continue
    }
    seenGenerated.set(key, item)
    dedupedGenerated.push(item)
  }

  assertNoCardTableOverlap(
    tableName,
    dedupedGenerated.map(getKey),
    handwritten.map(getKey)
  )

  const anchored = new Map<string, T[]>()
  const trailing: T[] = []
  const allKeySet = new Set<string>([
    ...handwritten.map(getKey),
    ...dedupedGenerated.map(getKey)
  ])

  for (const item of dedupedGenerated) {
    const key = getKey(item)
    const anchor = Object.hasOwn(insertBefore, key) ? insertBefore[key] : undefined
    if (anchor && anchor !== key && allKeySet.has(anchor)) {
      const bucket = anchored.get(anchor) ?? []
      bucket.push(item)
      anchored.set(anchor, bucket)
    } else {
      trailing.push(item)
    }
  }

  const merged: T[] = []
  const emitted = new Set<string>()
  const visiting = new Set<string>()
  const emitWithAnchored = (item: T): void => {
    const key = getKey(item)
    if (emitted.has(key)) {
      return
    }
    if (visiting.has(key)) {
      throw new Error(`Cyclic insertBefore anchor involving "${key}" in table "${tableName}".`)
    }
    visiting.add(key)
    const before = anchored.get(key)
    if (before) {
      for (const child of before) {
        emitWithAnchored(child)
      }
    }
    visiting.delete(key)
    emitted.add(key)
    merged.push(item)
  }

  for (const item of handwritten) {
    emitWithAnchored(item)
  }
  for (const item of trailing) {
    emitWithAnchored(item)
  }
  for (const item of dedupedGenerated) {
    emitWithAnchored(item)
  }
  return merged
}

export function mergeOrderedEntries<K extends string, V>(options: {
  tableName: string
  generated: readonly (readonly [K, V])[]
  handwritten: readonly (readonly [K, V])[]
  insertBefore?: Readonly<Record<string, string>>
  allowSharedGeneratedKeys?: boolean
  valuesEqual?: (left: V, right: V) => boolean
}): readonly (readonly [K, V])[] {
  const { valuesEqual = (left, right) => left === right } = options
  return mergeOrderedItems<readonly [K, V]>({
    tableName: options.tableName,
    generated: options.generated,
    handwritten: options.handwritten,
    getKey: ([key]) => key,
    insertBefore: options.insertBefore,
    allowSharedGeneratedKeys: options.allowSharedGeneratedKeys,
    valuesEqual: ([, left], [, right]) => valuesEqual(left, right)
  })
}

export function mergeOrderedRecord<K extends string, V>(options: {
  tableName: string
  generated: readonly (readonly [K, V])[]
  handwritten: readonly (readonly [K, V])[]
  insertBefore?: Readonly<Record<string, string>>
  allowSharedGeneratedKeys?: boolean
  valuesEqual?: (left: V, right: V) => boolean
}): Record<K, V> {
  const entries = mergeOrderedEntries(options)
  const out: Record<string, V> = {}
  for (const [key, value] of entries) {
    out[key] = value
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: every entry key has type K.
  return out as Record<K, V>
}

export function mergeOrderedNames<T extends string>(options: {
  tableName: string
  generated: readonly T[]
  handwritten: readonly T[]
  insertBefore?: Readonly<Record<string, string>>
}): readonly [T, ...T[]] {
  const merged = mergeOrderedItems<T>({
    tableName: options.tableName,
    generated: options.generated,
    handwritten: options.handwritten,
    getKey: (name) => name,
    insertBefore: options.insertBefore
  })
  if (merged.length === 0) {
    throw new Error(`Merged table "${options.tableName}" must not be empty.`)
  }
  return [merged[0]!, ...merged.slice(1)]
}
