import type { DocumentMarkKind, DocumentMarks } from "../types";

/** Signature and company stamp printed on purchase orders and A4 invoices. Shared by the PC and the web. */

export const DOCUMENT_MARK_LABELS: Record<DocumentMarkKind, string> = { signature: "Signature", cachet: "Cachet" };
export const NO_DOCUMENT_MARKS: DocumentMarks = { signature: null, cachet: null };
const MAX_MARK_LENGTH = 1_500_000;

export function isDocumentMarkKind(value: unknown): value is DocumentMarkKind {
  return value === "signature" || value === "cachet";
}

/** The image goes as-is into printed pages: only a plain PNG data address is accepted. */
export function isDocumentMarkImage(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_MARK_LENGTH && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}

export function assertDocumentMark(kind: unknown, image: unknown) {
  if (!isDocumentMarkKind(kind)) throw new Error("Image inconnue.");
  if (image !== null && !isDocumentMarkImage(image)) {
    throw new Error("Cette image ne peut pas etre enregistree. Choisissez une autre photo.");
  }
}

/** Space above the "Pour ..." line. Always there, so the document can also be signed by hand. */
export function documentMarksHtml(marks: DocumentMarks) {
  const image = (kind: DocumentMarkKind) =>
    isDocumentMarkImage(marks[kind]) ? `<img class="mark-${kind}" src="${marks[kind]}" alt="${DOCUMENT_MARK_LABELS[kind]}" />` : "";
  return `<div class="marks${marks.signature ? " marks-signed" : ""}">${image("signature")}${image("cachet")}</div>`;
}

export const DOCUMENT_MARKS_CSS = `
      .marks { position: relative; width: 72mm; max-width: 100%; height: 32mm; margin: 0 auto; }
      .marks img { position: absolute; object-fit: contain; }
      .marks .mark-cachet { height: 32mm; max-width: 60mm; top: 0; left: 50%; transform: translateX(-50%); }
      .marks .mark-signature { height: 22mm; max-width: 46mm; left: 3mm; bottom: 1mm; object-position: left bottom; }
      .marks.marks-signed .mark-cachet { left: auto; right: 6mm; transform: none; max-width: 42mm; object-position: right center; mix-blend-mode: multiply; }
      .marks, .marks img { -webkit-print-color-adjust: exact; print-color-adjust: exact; }`;
