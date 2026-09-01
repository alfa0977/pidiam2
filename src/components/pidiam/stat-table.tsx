"use client";

import * as React from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/pidiam/skeleton";
import { Inbox } from "lucide-react";
import { cn } from "@/lib/utils";

export interface StatColumn<Row> {
  key: string;
  header: React.ReactNode;
  align?: "left" | "right" | "center";
  className?: string;
  render: (row: Row, index: number) => React.ReactNode;
}

export interface StatTableProps<Row> {
  columns: StatColumn<Row>[];
  rows: Row[];
  rowKey: (row: Row, index: number) => string;
  loading?: boolean;
  skeletonRows?: number;
  emptyHint?: string;
  onRowClick?: (row: Row, index: number) => void;
  maxHeightClass?: string;
  className?: string;
}

export function StatTable<Row>({
  columns,
  rows,
  rowKey,
  loading,
  skeletonRows = 5,
  emptyHint = "No data yet",
  onRowClick,
  maxHeightClass = "max-h-96",
  className,
}: StatTableProps<Row>) {
  const alignCls = (align?: string) =>
    align === "right"
      ? "text-right"
      : align === "center"
        ? "text-center"
        : "text-left";

  return (
    <div className={cn("overflow-y-auto", maxHeightClass, className)}>
      <Table>
        <TableHeader className="sticky top-0 z-10 bg-card">
          <TableRow className="hover:bg-transparent">
            {columns.map((col) => (
              <TableHead
                key={col.key}
                className={cn(alignCls(col.align), col.className)}
              >
                {col.header}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading ? (
            Array.from({ length: skeletonRows }).map((_, i) => (
              <TableRow key={`sk-${i}`}>
                {columns.map((col) => (
                  <TableCell key={col.key} className={alignCls(col.align)}>
                    <Skeleton className="h-4 w-full max-w-24" />
                  </TableCell>
                ))}
              </TableRow>
            ))
          ) : rows.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={columns.length}
                className="h-24 text-center text-muted-foreground"
              >
                <div className="flex flex-col items-center gap-2">
                  <Inbox className="h-6 w-6 opacity-50" aria-hidden />
                  <span className="text-sm">{emptyHint}</span>
                </div>
              </TableCell>
            </TableRow>
          ) : (
            rows.map((row, i) => (
              <TableRow
                key={rowKey(row, i)}
                onClick={onRowClick ? () => onRowClick(row, i) : undefined}
                className={onRowClick ? "cursor-pointer" : undefined}
              >
                {columns.map((col) => (
                  <TableCell
                    key={col.key}
                    className={cn(alignCls(col.align), col.className)}
                  >
                    {col.render(row, i)}
                  </TableCell>
                ))}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}
