import type {ReactNode} from "react";

import {Table} from "@heroui/react";

import {ResponsiveRows, RowCard, RowCards} from "../ResponsiveRows";

/** Раздел справочника с заголовком и таблицей. */
export function RefSection({title, count, hint, actions, children}: {title: string; count?: number; hint?: ReactNode; actions?: ReactNode; children: ReactNode}) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <h2 className="text-foreground text-base font-medium">
            {title}
            {count != null ? <span className="text-muted"> · {count}</span> : null}
          </h2>
          {actions}
        </div>
        {hint ? <p className="text-muted text-xs">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}

type MobileColumns = {title?: number; prefix?: number; badge?: number; description?: number; pair?: number[]};
type ReferenceColumn = {label: string; width?: number | string};

export function RefTable({label, columns, rows, mobile = {}}: {
  label: string;
  columns: ReferenceColumn[];
  rows: {key: string; cells: ReactNode[]; tone?: string}[];
  mobile?: MobileColumns;
}) {
  const {title = 0, prefix, badge, description, pair} = mobile;
  const fields = columns.map((_, index) => index).filter((index) => index !== title && index !== prefix && index !== badge);

  return (
    <ResponsiveRows desktop={
      <Table>
        <Table.ScrollContainer>
          <Table.Content aria-label={label} className="table-fixed">
            <Table.Header>
              {columns.map((column, index) => (
                <Table.Column key={column.label} id={column.label} isRowHeader={index === title} style={{width: column.width}}>
                  {column.label}
                </Table.Column>
              ))}
            </Table.Header>
            <Table.Body>
              {rows.map((row) => (
                <Table.Row key={row.key} id={row.key} className={row.tone}>
                  {columns.map((column, index) => (
                    <Table.Cell key={column.label} className="align-top [overflow-wrap:anywhere]">
                      {row.cells[index] ?? <span className="text-muted">—</span>}
                    </Table.Cell>
                  ))}
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Content>
        </Table.ScrollContainer>
      </Table>
    }>
      <RowCards label={label}>
        {rows.map((row) => (
          <RowCard key={row.key} title={
            prefix == null ? row.cells[title] : (
              <span className="flex min-w-0 items-baseline gap-2">
                <span className="shrink-0 text-xs font-medium tabular-nums">{row.cells[prefix]}</span>
                <span className="min-w-0">{row.cells[title]}</span>
              </span>
            )
          }>
            {badge != null && <div className="self-start">{row.cells[badge]}</div>}
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2.5">
              {fields.filter((index) => row.cells[index] != null).map((index) => (
                <div key={index} className={`flex min-w-0 flex-col gap-0.5 ${pair?.includes(index) ? "" : "col-span-full"}`}>
                  <dt className={index === description ? "sr-only" : "text-muted text-xs leading-4"}>{columns[index].label}</dt>
                  <dd className="text-foreground text-sm leading-snug [overflow-wrap:anywhere]">{row.cells[index]}</dd>
                </div>
              ))}
            </dl>
          </RowCard>
        ))}
      </RowCards>
    </ResponsiveRows>
  );
}
