// All counts refer to the source model, before slicing and before synthetic simulation parts.
export const previewParts = 200_000
export const simulationPartsLimit = previewParts
export const editingParts = previewParts
export const previewFaces = 1_600_000
export function requireEditingSize(count: number) {
  if (count > editingParts)
    throw Error(
      '编辑上限为 20 万个方块与实体，本次超出 ' + (count - editingParts) + ' 个，已保留原状。',
    )
}
export function requireSimulationSize(count: number) {
  if (count > simulationPartsLimit) throw Error('模拟最多支持 20 万个方块与实体。请拆分投影。')
}
