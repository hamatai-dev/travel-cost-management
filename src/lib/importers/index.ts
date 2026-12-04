import type { NormalizedTransaction } from "@/types/transaction";
import {
  detectAppExportCsv,
  parseAppExportCsv,
  type AppExportParseResult,
} from "./appExport";
import { decodeCsvBuffer } from "./encoding";
import { eposAdapter } from "./epos";
import { rakutenAdapter } from "./rakuten";
import { smbcAdapter } from "./smbc";
import type { CsvAdapter } from "./types";
import { wiseAdapter } from "./wise";

export const adapters: CsvAdapter[] = [
  smbcAdapter,
  eposAdapter,
  rakutenAdapter,
  wiseAdapter,
];

export const APP_EXPORT_LABEL = "このアプリの書き出し形式";

export type ParseCsvResult =
  | { kind: "card"; adapter: CsvAdapter; transactions: NormalizedTransaction[] }
  | { kind: "app"; label: typeof APP_EXPORT_LABEL; parsed: AppExportParseResult };

/**
 * デコード済みのCSV全文から形式を判定して読む。
 * アプリの書き出し形式は見出しが完全一致したときだけ認識するため、先に判定する
 * (支払い種別の列に「三井住友カード」などが入っていても、カード会社と間違えない)。
 */
export function parseCsvText(text: string): ParseCsvResult {
  if (detectAppExportCsv(text)) {
    return { kind: "app", label: APP_EXPORT_LABEL, parsed: parseAppExportCsv(text) };
  }

  const adapter = adapters.find((a) => a.detect(text));
  if (!adapter) throw new UnrecognizedCsvFormatError();

  return { kind: "card", adapter, transactions: adapter.parse(text) };
}

export class UnrecognizedCsvFormatError extends Error {
  constructor() {
    super(
      "対応しているカード会社/Wise/このアプリの書き出し形式と一致しませんでした。フォーマットが変更された可能性があります。",
    );
  }
}

export async function parseCsvFile(file: File): Promise<ParseCsvResult> {
  const buffer = await file.arrayBuffer();
  return parseCsvText(decodeCsvBuffer(buffer));
}
