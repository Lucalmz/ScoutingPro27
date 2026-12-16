export type Cell = string | number | boolean;
export type Row = Record<string, Cell>;
export type Table = Record<string, Row>;
export type Tables = Record<string, Table>;

export interface Store {
  getTables: () => Tables;
  getTableIds: () => string[];
  getTable: (tableId: string) => Table;
  getRowIds: (tableId: string) => string[];
  getRow: (tableId: string, rowId: string) => Row;
  getCell: (tableId: string, rowId: string, cellId: string) => Cell | undefined;
  setCell: (tableId: string, rowId: string, cellId: string, cell: Cell) => Store;
  delCell: (tableId: string, rowId: string, cellId: string) => Store;
  setRow: (tableId: string, rowId: string, row: Row) => Store;
  delRow: (tableId: string, rowId: string) => Store;
  delTable: (tableId: string) => Store;
  hasRow: (tableId: string, rowId: string) => boolean;
  transaction: <T>(actions: () => T) => T;
}

export interface MergeableStore extends Store {
  getMergeableContent: () => [
    [Record<string, [Record<string, [Record<string, [Cell, string, number]>, string, number]>, string, number]>, string, number],
    [Record<string, [Cell, string, number]>, string, number],
  ];
  applyMergeableChanges: (changes: unknown) => MergeableStore;
}

export function createMergeableStore(): MergeableStore {
  const tables: Tables = {};

  const store: MergeableStore = {
    getTables: () => tables,
    getTableIds: () => Object.keys(tables),
    getTable: (tableId) => tables[tableId] ?? {},
    getRowIds: (tableId) => Object.keys(tables[tableId] ?? {}),
    getRow: (tableId, rowId) => ({ ...(tables[tableId]?.[rowId] ?? {}) }),
    getCell: (tableId, rowId, cellId) => tables[tableId]?.[rowId]?.[cellId],
    setCell: (tableId, rowId, cellId, cell) => {
      if (!tables[tableId]) tables[tableId] = {};
      if (!tables[tableId][rowId]) tables[tableId][rowId] = {};
      tables[tableId][rowId][cellId] = cell;
      return store;
    },
    delCell: (tableId, rowId, cellId) => {
      if (tables[tableId]?.[rowId]) delete tables[tableId][rowId][cellId];
      return store;
    },
    setRow: (tableId, rowId, row) => {
      if (!tables[tableId]) tables[tableId] = {};
      tables[tableId][rowId] = { ...row };
      return store;
    },
    delRow: (tableId, rowId) => {
      if (tables[tableId]) delete tables[tableId][rowId];
      return store;
    },
    delTable: (tableId) => {
      delete tables[tableId];
      return store;
    },
    hasRow: (tableId, rowId) => Boolean(tables[tableId]?.[rowId]),
    transaction: <T,>(actions: () => T) => actions(),
    getMergeableContent: () => {
      const stampTables: Record<string, [Record<string, [Record<string, [Cell, string, number]>, string, number]>, string, number]> = {};
      const hlc = '0000000000000000';
      for (const [tableId, table] of Object.entries(tables)) {
        const rowsStamp: Record<string, [Record<string, [Cell, string, number]>, string, number]> = {};
        for (const [rowId, row] of Object.entries(table)) {
          const cellsStamp: Record<string, [Cell, string, number]> = {};
          for (const [cellId, cellVal] of Object.entries(row)) {
            cellsStamp[cellId] = [cellVal, hlc, 0];
          }
          rowsStamp[rowId] = [cellsStamp, hlc, 0];
        }
        stampTables[tableId] = [rowsStamp, hlc, 0];
      }
      return [[stampTables, hlc, 0], [{}, hlc, 0]];
    },
    applyMergeableChanges: () => store,
  };

  return store;
}
