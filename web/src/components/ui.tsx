import { Download } from "lucide-react";
import type { RequestStatus } from "@/lib/types";
import { STATUS_COLOR, STATUS_LABEL } from "@/lib/format";

export function StatusBadge({ status }: { status: RequestStatus }) {
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_COLOR[status]}`}>
      {STATUS_LABEL[status]}
    </span>
  );
}

export function PageTitle({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <h1 className="border-l-4 border-yellow-400 pl-3 text-2xl font-bold text-blue-950">{title}</h1>
      {children}
    </div>
  );
}

export function Card({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-slate-100 bg-white p-5 shadow-sm">
      {title && <h2 className="mb-4 font-semibold text-blue-950">{title}</h2>}
      {children}
    </section>
  );
}

export function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-gray-700">{label}</span>
      {children}
    </label>
  );
}

export const inputBase =
  "rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600";
export const inputClass = `w-full ${inputBase}`;

export function Table({ head, children }: { head: string[]; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-100 bg-white shadow-sm">
      <table className="min-w-full text-sm">
        <thead className="bg-blue-900 text-left text-xs uppercase tracking-wide text-white">
          <tr>
            {head.map((h) => (
              <th key={h} className="px-4 py-3 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">{children}</tbody>
      </table>
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg border border-dashed border-gray-300 p-6 text-center text-sm text-gray-500">{children}</p>;
}

/** Saves a request document to the user's device. */
export function DownloadButton({ docId, label = "Download" }: { docId: string; label?: string }) {
  return (
    <a
      href={`/admin/documents/${docId}/download`}
      className="inline-flex items-center gap-1 rounded-md bg-yellow-400 px-2.5 py-1 text-xs font-semibold text-blue-950 hover:bg-yellow-300"
    >
      <Download className="h-3.5 w-3.5" aria-hidden />
      {label}
    </a>
  );
}
