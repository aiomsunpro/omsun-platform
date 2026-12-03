import { NextResponse, type NextRequest } from "next/server";
import { requireStaff } from "@/lib/auth";

// Download one request document. The signed-in staff member must be allowed
// to see the document (row-level security on request_documents and on the
// storage bucket decides), then we send them to a short-lived signed link that
// tells the browser to save the file instead of opening it.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase } = await requireStaff();

  const { data: doc } = await supabase
    .from("request_documents")
    .select("document_name, storage_path, service_requests(request_number)")
    .eq("id", id)
    .maybeSingle<{ document_name: string; storage_path: string; service_requests: { request_number: string } | null }>();
  if (!doc) return new NextResponse("Document not found.", { status: 404 });

  const { data, error } = await supabase.storage
    .from("request-documents")
    .createSignedUrl(doc.storage_path, 60, { download: downloadName(doc) });
  if (error || !data?.signedUrl) {
    return new NextResponse("You can't download this document.", { status: 403 });
  }
  return NextResponse.redirect(data.signedUrl);
}

/** e.g. "REQ-2026-00012 Aadhaar Card.pdf" */
function downloadName(doc: { document_name: string; storage_path: string; service_requests: { request_number: string } | null }) {
  const ext = doc.storage_path.match(/\.[A-Za-z0-9]{1,6}$/)?.[0] ?? "";
  const base = [doc.service_requests?.request_number, doc.document_name]
    .filter(Boolean)
    .join(" ")
    .replace(/[\\/:*?"<>|]+/g, "_")
    .trim()
    .slice(0, 120);
  return base.toLowerCase().endsWith(ext.toLowerCase()) ? base : base + ext;
}
