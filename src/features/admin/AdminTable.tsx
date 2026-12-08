import type { UseQueryResult } from "@tanstack/react-query";
import { ErrorState, LoadingSpinner } from "@/components/portal";
import type { Row } from "@/api/admin/hooks";
import { AccessDeniedError } from "@/api/legacy/fetch";

export type ColumnDef = { key: string; label: string };

function cell(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value))
    return new Date(value).toLocaleString();
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/** Renders a Legacy_API list. Access-denied shows fixed text, never the server's detail. */
export function AdminTable({
  title,
  query,
  columns,
}: {
  title: string;
  query: UseQueryResult<Row[]>;
  columns: ColumnDef[];
}) {
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold" style={{ color: "#1c1c1a" }}>
        {title}
      </h2>
      {query.isLoading && <LoadingSpinner message={`Loading ${title.toLowerCase()}…`} />}
      {query.isError && (
        <ErrorState
          title={query.error instanceof AccessDeniedError ? "Access denied" : "Could not load data"}
          message={query.error instanceof Error ? query.error.message : "Please try again."}
          onRetry={
            query.error instanceof AccessDeniedError ? undefined : () => void query.refetch()
          }
        />
      )}
      {query.data && (
        <div className="overflow-x-auto" style={{ border: "1px solid #e0dbd2" }}>
          <table className="min-w-full bg-white text-sm" aria-label={title}>
            <thead>
              <tr style={{ background: "#faf8f4", borderBottom: "1px solid #e0dbd2" }}>
                {columns.map((c) => (
                  <th
                    key={c.key}
                    scope="col"
                    className="px-4 py-3 text-left text-[10px] font-semibold uppercase tracking-widest"
                    style={{ color: "#8a8a82" }}
                  >
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {query.data.length === 0 ? (
                <tr>
                  <td
                    colSpan={columns.length}
                    className="py-8 text-center text-xs"
                    style={{ color: "#8a8a82" }}
                  >
                    Nothing to show.
                  </td>
                </tr>
              ) : (
                query.data.map((row, i) => (
                  <tr key={String(row.id ?? i)} style={{ borderBottom: "1px solid #f0ede8" }}>
                    {columns.map((c) => (
                      <td
                        key={c.key}
                        className="whitespace-nowrap px-4 py-2"
                        style={{ color: "#3a3a32" }}
                      >
                        {cell(row[c.key])}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
