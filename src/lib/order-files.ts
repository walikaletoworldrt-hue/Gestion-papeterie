import type { SupabaseClient } from "@supabase/supabase-js";
import type { DesktopApi } from "../types";
import { detectOrderFileType, MAX_ORDER_FILE_BYTES, PURCHASE_ORDER_FILES_BUCKET } from "./purchase-orders";

/** Documents of the purchase orders: preparation before saving, and exchange with Supabase Storage. */

// Enough to read a price list, light enough for a slow connection.
const MAX_IMAGE_SIDE = 2000;
const IMAGE_QUALITY = 0.82;
const SMALL_IMAGE_BYTES = 400 * 1024;

/** Reads the file chosen by the user; photos are reduced and turned into JPEG. */
export async function prepareOrderFile(file: File): Promise<{ fileName: string; mimeType: string; bytes: Uint8Array }> {
  // Before loading it in memory: a phone video or a scan of 200 pages.
  if (file.size > MAX_ORDER_FILE_BYTES * 4) {
    throw new Error(`${file.name} est trop lourd. Envoyez un fichier de moins de 10 Mo.`);
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mimeType = detectOrderFileType(bytes);
  if (mimeType === "application/pdf") {
    if (bytes.byteLength > MAX_ORDER_FILE_BYTES) {
      throw new Error(`${file.name} depasse 10 Mo. Envoyez un fichier plus leger.`);
    }
    return { fileName: file.name, mimeType, bytes };
  }
  if (mimeType && bytes.byteLength <= SMALL_IMAGE_BYTES) {
    return { fileName: file.name, mimeType, bytes };
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error(`${file.name} ne peut pas etre lu. Choisissez une photo (JPG, PNG, WEBP) ou un PDF.`);
  }
  try {
    const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error(`${file.name} ne peut pas etre prepare.`);
    // JPEG has no transparency: a transparent capture would turn black.
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", IMAGE_QUALITY));
    if (!blob) throw new Error(`${file.name} ne peut pas etre prepare.`);
    if (mimeType && blob.size >= bytes.byteLength && bytes.byteLength <= MAX_ORDER_FILE_BYTES) {
      return { fileName: file.name, mimeType, bytes };
    }
    return {
      fileName: `${file.name.replace(/\.[^.]+$/, "")}.jpg`,
      mimeType: "image/jpeg",
      bytes: new Uint8Array(await blob.arrayBuffer()),
    };
  } finally {
    bitmap.close();
  }
}

export async function uploadOrderFile(client: SupabaseClient, storagePath: string, mimeType: string, bytes: Uint8Array) {
  // upsert: sending again after an interrupted upload is harmless, the name is unique to this document.
  const result = await client.storage
    .from(PURCHASE_ORDER_FILES_BUCKET)
    .upload(storagePath, new Blob([bytes as BlobPart], { type: mimeType }), { contentType: mimeType, upsert: true });
  if (result.error) throw new Error(storageErrorMessage(result.error.message));
}

export async function removeOrderFiles(client: SupabaseClient, storagePaths: string[]) {
  if (storagePaths.length === 0) return;
  const result = await client.storage.from(PURCHASE_ORDER_FILES_BUCKET).remove(storagePaths);
  if (result.error) throw new Error(storageErrorMessage(result.error.message));
}

export async function downloadOrderFile(client: SupabaseClient, storagePath: string): Promise<Blob> {
  const result = await client.storage.from(PURCHASE_ORDER_FILES_BUCKET).download(storagePath);
  if (result.error || !result.data) {
    // Storage errors carry the HTTP answer instead of a message.
    const status = (result.error as { status?: number; originalError?: { status?: number } } | null)?.status ??
      (result.error as { originalError?: { status?: number } } | null)?.originalError?.status;
    if (status === 400 || status === 404) {
      throw new Error("Ce document n'est pas encore dans le cloud. Synchronisez d'abord le poste sur lequel il a ete ajoute.");
    }
    throw new Error("Ce document n'a pas pu etre telecharge. Verifiez la connexion Internet puis reessayez.");
  }
  return result.data;
}

function storageErrorMessage(message: string) {
  if (/bucket not found/i.test(message)) {
    return "Supabase n'est pas a jour : executez database/supabase-prix-commandes-migration.sql dans Supabase > SQL Editor.";
  }
  if (/row-level security|unauthorized/i.test(message)) {
    return "le cloud a refuse ce document. Seuls les administrateurs peuvent envoyer les documents des commandes.";
  }
  return message;
}

/** Sends the documents added on this PC, and removes the ones deleted. Returns what could not be done. */
export async function transferOrderFiles(client: SupabaseClient, api: DesktopApi): Promise<string[]> {
  const failures: string[] = [];
  for (const transfer of await api.listPurchaseOrderFileTransfers()) {
    try {
      if (transfer.action === "delete") {
        await removeOrderFiles(client, [transfer.storagePath]);
      } else {
        const bytes = await api.readPurchaseOrderFile(transfer.storagePath);
        if (bytes) {
          await uploadOrderFile(client, transfer.storagePath, transfer.mimeType, bytes);
        } else {
          failures.push("Un document de commande n'existe plus sur ce PC : ajoutez-le de nouveau au bon.");
        }
      }
      await api.finishPurchaseOrderFileTransfer(transfer.storagePath, transfer.action);
    } catch (error) {
      failures.push(`Document de commande : ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return failures;
}
