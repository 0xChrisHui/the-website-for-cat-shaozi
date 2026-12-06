"use client";

import { useState } from "react";
import { ToggleGroup } from "radix-ui";
import {
  createTable, getCoreRowModel, getSortedRowModel, type ColumnDef, type SortingState, type VisibilityState,
} from "@tanstack/react-table";
import { Table } from "@/components/ui/table";
import type { InboxQuery } from "./query";
import { RecordEditor, type ContentRecord, type FieldColumn } from "./row-editor";
import styles from "./content-views.module.css";

const labels: Record<FieldColumn, string> = {
  photo: "照片", date: "内容日期", title: "标题", caption: "图注", tags: "标签", diary: "日记正文", state: "状态", actions: "操作",
};
const fields = Object.keys(labels) as FieldColumn[];
const optional: FieldColumn[] = fields.filter((field) => field !== "photo" && field !== "actions");
const sortAccessors: Partial<Record<FieldColumn, (record: ContentRecord) => string | undefined>> = {
  date: (record) => record.contentDate ?? undefined,
  title: (record) => record.title,
  state: (record) => record.state,
};
const definitions: ColumnDef<ContentRecord>[] = fields.map((id) => ({
  id, header: labels[id], accessorFn: sortAccessors[id],
  enableSorting: Boolean(sortAccessors[id]), enableHiding: optional.includes(id), sortUndefined: "last",
}));

export function ContentViews({ records, query }: { records: ContentRecord[]; query: InboxQuery }) {
  const [visibility, setVisibility] = useState<VisibilityState>({});
  const [sorting, setSorting] = useState<SortingState>([]);
  const table = createTable({
    data: records, columns: definitions, getRowId: (record) => record.id,
    state: { sorting, columnVisibility: visibility, columnPinning: { left: [], right: [] } },
    onSortingChange: setSorting, onColumnVisibilityChange: setVisibility,
    onStateChange: () => {}, renderFallbackValue: null,
    getCoreRowModel: getCoreRowModel(), getSortedRowModel: getSortedRowModel(),
  });
  const visible = table.getVisibleLeafColumns().map((column) => column.id as FieldColumn);
  const editors = (rows: ContentRecord[], columns: FieldColumn[]) => rows.map((record) => (
    <RecordEditor key={record.id} record={record} query={query} columns={columns} />
  ));

  if (query.view === "album") return <div className={styles.album}>{editors(records, fields)}</div>;
  if (query.view === "date") {
    const groups = Map.groupBy(records, (record) => record.contentDate);
    const dates = [...groups.keys()].sort((a, b) => a === b ? 0 : !a ? 1 : !b ? -1 : b.localeCompare(a));
    return <div className={styles.chronology}>{dates.map((date) => (
      <section key={date ?? "undated"} className={styles.day}>
        <h3>{date ? <time dateTime={date}>{date}</time> : "无日期"}</h3>
        <div className={styles.album}>{editors(groups.get(date)!, fields)}</div>
      </section>
    ))}</div>;
  }

  return <div className={styles.shell}>
    <details className={styles.columnPicker}>
      <summary>显示列</summary>
      <ToggleGroup.Root type="multiple" aria-label="显示列" value={optional.filter((id) => table.getColumn(id)?.getIsVisible())}
        onValueChange={(value) => table.setColumnVisibility(Object.fromEntries(optional.map((id) => [id, value.includes(id)])))}>
        {optional.map((id) => <ToggleGroup.Item value={id} key={id}>{labels[id]}</ToggleGroup.Item>)}
      </ToggleGroup.Root>
    </details>
    <div className={styles.scroller} tabIndex={0} role="region" aria-label="可横向滚动的内容表格">
      <Table aria-label="内容表格" className={styles.table}>
        <thead>{table.getHeaderGroups().map((group) => (
          <tr key={group.id}>{group.headers.map(({ column }) => {
            const id = column.id as FieldColumn;
            const sort = column.getIsSorted();
            return <th scope="col" key={id} aria-sort={sort === "asc" ? "ascending" : sort === "desc" ? "descending" : undefined}>
              {column.getCanSort() ? <button type="button" onClick={column.getToggleSortingHandler()}
                aria-label={`按${labels[id]}排序当前页`}>
                {labels[id]} <span aria-hidden="true">{sort === "asc" ? "↑" : sort === "desc" ? "↓" : "↕"}</span>
              </button> : labels[id]}
            </th>;
          })}</tr>
        ))}</thead>
        <tbody>{editors(table.getRowModel().rows.map((row) => row.original), visible)}</tbody>
      </Table>
    </div>
  </div>;
}
