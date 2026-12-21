import type { SupabaseClient } from "@supabase/supabase-js";
import type { DesktopApi, DocumentMarkKind } from "../types";
import { isDocumentMarkKind } from "./document-marks";

/**
 * Signature and stamp between this PC and Supabase, apart from the row sync: the cloud hides the signature
 * from the other users, and the row sync would then never offer it again to the super admin.
 */
export async function syncDocumentMarks(client: SupabaseClient, api: DesktopApi, options: { push: boolean }): Promise<string[]> {
  try {
    if (options.push) {
      for (const mark of await api.listDocumentMarksToSend()) {
        const result = await client
          .from("document_marks")
          .upsert({ kind: mark.kind, image: mark.image }, { onConflict: "kind" })
          .select("updated_at")
          .single();
        if (result.error) throw new Error(documentMarksErrorMessage(result.error.message));
        await api.finishDocumentMarkSend(mark.kind, mark.changedAt, String((result.data as { updated_at: string }).updated_at));
      }
    }

    // Versions first: the images are only downloaded when they changed.
    const versions = await client.from("document_marks").select("kind, updated_at");
    if (versions.error) throw new Error(documentMarksErrorMessage(versions.error.message));
    const local = new Map((await api.listDocumentMarkVersions()).map((entry) => [entry.kind, entry.updatedAt]));
    const changed = ((versions.data ?? []) as Array<{ kind: DocumentMarkKind; updated_at: string }>)
      .filter((row) => isDocumentMarkKind(row.kind) && local.get(row.kind) !== row.updated_at)
      .map((row) => row.kind);
    if (changed.length === 0) return [];

    const images = await client.from("document_marks").select("kind, image, updated_at").in("kind", changed);
    if (images.error) throw new Error(documentMarksErrorMessage(images.error.message));
    for (const row of (images.data ?? []) as Array<{ kind: DocumentMarkKind; image: string | null; updated_at: string }>) {
      await api.storeDocumentMark(row.kind, row.image, row.updated_at);
    }
    return [];
  } catch (error) {
    return [`Signature et cachet : ${error instanceof Error ? error.message : String(error)}`];
  }
}

export function documentMarksErrorMessage(message: string) {
  return /does not exist|schema cache|could not find/i.test(message)
    ? "Supabase n'est pas a jour : executez database/supabase-signature-cachet-migration.sql dans Supabase > SQL Editor."
    : message;
}
