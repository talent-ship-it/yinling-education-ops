// The database checks every lesson of each changed teacher inside one short statement limit.
export const PAYROLL_SAVE_BATCH_SIZE = 15;

/** The write may have been saved, but the rows read since then do not prove it. */
export class PayrollSaveUnconfirmed extends Error {}

/** A newer version with other content arrived before this write's receipt. */
export function staleReceiptError(entity: string) {
  const message = `${entity} 权威保存回执已过期，请刷新后重试`;
  return entity === "payroll" ? new PayrollSaveUnconfirmed(message) : new Error(message);
}

/** Drops the saved edits. A draft that changed after it was sent stays. */
export function withoutSaved<K, V>(edits: ReadonlyMap<K, V>, saved: ReadonlyMap<K, V>) {
  return new Map([...edits].filter(([id, draft]) => !saved.has(id) || saved.get(id) !== draft));
}

/** Saves the edits in separate writes. `saved` receives each part after its write is confirmed. */
export async function savePayrollInBatches<K, V>(
  edits: ReadonlyMap<K, V>,
  save: (part: Map<K, V>) => Promise<void>,
  saved: (part: Map<K, V>) => void,
) {
  const entries = [...edits];
  for (let start = 0; start < entries.length; start += PAYROLL_SAVE_BATCH_SIZE) {
    const part = new Map(entries.slice(start, start + PAYROLL_SAVE_BATCH_SIZE));
    try {
      await save(part);
    } catch (error) {
      const unconfirmed = error instanceof PayrollSaveUnconfirmed;
      if (!start && !unconfirmed) throw error;
      const left = entries.length - start;
      const counts = unconfirmed
        ? `已确认保存 ${start} 位，${part.size} 位结果待确认，${left - part.size} 位未保存`
        : `已保存 ${start} 位，其余 ${left} 位未保存`;
      const reason = error instanceof Error ? error.message : "保存未完成，请重新核对。";
      throw new Error(`${counts}：${reason}`, { cause: error });
    }
    saved(part);
  }
}
