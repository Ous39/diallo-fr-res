import { t as uiText } from "@/lib/language";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { EmptyState } from "@/components/ui-state";

interface Column<T> {
  key: string;
  header: string;
  render?: (item: T) => React.ReactNode;
  className?: string;
}

interface DataTableProps<T> {
  data: T[];
  columns: Column<T>[];
  isLoading?: boolean;
  emptyMessage?: string;
  onRowClick?: (item: T) => void;
  getRowId?: (item: T) => string | number;
  rowClassName?: (item: T) => string;
}

export function DataTable<T extends Record<string, any>>({
  data,
  columns,
  isLoading,
  emptyMessage = "No data found",
  onRowClick,
  getRowId,
  rowClassName,
}: DataTableProps<T>) {
  if (isLoading) {
    return (
      <div className="responsive-table rounded-xl border bg-card shadow-sm">
        <Table>
          <TableHeader>
            <TableRow>
              {columns.map((col) => (
                <TableHead key={col.key} className={col.className}>
                  {col.header}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {Array.from({ length: 5 }).map((_, i) => (
              <TableRow key={i}>
                {columns.map((col) => (
                  <TableCell key={col.key}>
                    <Skeleton className="h-6 w-full" />
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    );
  }

  if (data.length === 0) {
    return (
      <EmptyState
        title={emptyMessage}
        description={uiText("Try changing your search/filter, or create a new record if this module is still empty.")}
      />
    );
  }

  return (
    <div className="responsive-table rounded-xl border bg-card shadow-sm">
      <Table>
        <TableHeader>
          <TableRow>
            {columns.map((col) => (
              <TableHead key={col.key} className={col.className}>
                {col.header}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.map((item, index) => (
            <TableRow
              key={getRowId ? getRowId(item) : index}
              className={cn(onRowClick && "cursor-pointer", rowClassName?.(item))}
              tabIndex={onRowClick?0:undefined}
              onKeyDown={e=>{
                if(onRowClick && e.currentTarget===e.target && (e.key==="Enter"||e.key===" ")){
                  e.preventDefault();
                  onRowClick(item);
                }
              }}
              onClick={e=>{if(!(e.target as Element).closest("button,a,input,select,[role=checkbox],[role=switch]"))onRowClick?.(item)}}
              data-testid={`table-row-${getRowId ? getRowId(item) : index}`}
            >
              {columns.map((col) => (
                <TableCell key={col.key} data-heading={col.header} className={col.className}>
                  {col.render ? col.render(item) : item[col.key]}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
