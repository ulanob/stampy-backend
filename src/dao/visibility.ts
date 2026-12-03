// Shared rows have no owner; private rows are visible only to their owner.
// `table` is a constant supplied by the DAO, never user input.
export function visibleTo(table: string, viewerParam: number): string {
  return `(${table}.owner_user_id IS NULL OR ${table}.owner_user_id = $${viewerParam})`;
}
